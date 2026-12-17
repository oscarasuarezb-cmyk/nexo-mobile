// V43.1: a durable local mirror per signed-in account. Tool dispatch never occurs on read.
const History431=(()=>{
 const key=r=>r.kind+':'+r.id
 const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
 const same=(a,b)=>a&&b&&canonical(a.body)===canonical(b.body)&&a.parent===b.parent
 const fields=(o,list)=>Object.fromEntries(list.split(' ').filter(k=>o?.[k]!=null).map(k=>[k,o[k]]))
 function reference(r){
   const ref=fields(r,'id kind label pageId title')
   if(['task','reminder','meeting','page'].includes(ref.kind))return ref
   // Earlier exact answers and move proposals returned only an id and a label.
   const task=typeof allCards==='function'&&allCards().find(c=>c.id===ref.id)
   if(task)return {...ref,kind:'task',pageId:task._boardId}
   if(typeof state!=='undefined'){
     if(state.reminders?.some(x=>x.id===ref.id))return {...ref,kind:'reminder'}
     if(state.workspace?.meetings?.some(x=>x.pageId===ref.id))return {...ref,kind:'meeting'}
     if(state.pages?.some(x=>x.id===ref.id))return {...ref,kind:'page'}
   }
   return null
 }
 function project(threads,origin){
   const records=[]
   const put=(kind,id,body,parent='')=>records.push({kind,id,body,parent})
   for(const c of threads){
     put('thread',c.id,{title:c.title,createdAt:c.createdAt})
     for(const m of c.messages){
       if(!m.imported)put('message',m.id,{content:m.content,role:m.role,createdAt:m.createdAt,
         references:(m.references||[]).filter(r=>r?.id).map(reference).filter(Boolean)},c.id)
       for(const p of m.proposals||[]){
         if(p.remote)continue
         put('action',p.id,{origin,action:p.action,label:p.label||p.action,messageId:m.id,
           status:p.status||'pending',createdAt:m.createdAt,executions:p.executions||[],
           payload:fields(p.payload,'title taskId taskTitle boardId destinationBoardId sourceBoardId reminderId due_at status')},c.id)
       }
     }
   }
   return records
 }
 function merge(threads,mirror,uid){
   const byId=new Map(threads.map(c=>[c.id,c]))
   const rows=Object.values(mirror.rows)
   for(const r of rows.filter(r=>r.kind==='thread')){
     let c=byId.get(r.id)
     if(!c){
       c={id:r.id,ownerId:uid,schemaVersion:1,createdAt:r.body.createdAt,updatedAt:r.body.createdAt,messages:[]}
       byId.set(r.id,c)
     }
     if(!mirror.local[key(r)])c.title=r.body.title
   }
   const messages=new Map()
   for(const c of byId.values())for(const m of c.messages)messages.set(c.id+':'+m.id,m)
   for(const r of rows.filter(r=>r.kind==='message')){
     const c=byId.get(r.parent)
     if(!c||messages.has(c.id+':'+r.id))continue
     const m={id:r.id,...fields(r.body,'content role createdAt references'),proposals:[],imported:true}
     c.messages.push(m);messages.set(c.id+':'+r.id,m)
     if(Date.parse(m.createdAt)>Date.parse(c.updatedAt))c.updatedAt=m.createdAt
   }
   for(const r of rows.filter(r=>r.kind==='action')){
     const c=byId.get(r.parent)
     if(!c)continue
     const m=messages.get(c.id+':'+r.body.messageId)||c.messages.at(-1)
     if(!m)continue
     const existing=c.messages.flatMap(x=>x.proposals||[]).find(p=>p.id===r.id)
     if(existing&&!existing.remote){
       if(['executed','failed','cancelled','executing'].includes(r.body.status)&&existing.status==='pending')existing.status=r.body.status
       continue
     }
     const item={...r.body,id:r.id,remote:true}
     if(existing)Object.assign(existing,item)
     else (m.proposals??=[]).push(item)
   }
   for(const c of byId.values())c.messages.sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)||a.id.localeCompare(b.id))
   return [...byId.values()].sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt))
 }
 function storage(uid,value){
   return new Promise((resolve,reject)=>{
     const open=indexedDB.open('nexo-history-431',1)
     open.onupgradeneeded=()=>open.result.createObjectStore('accounts')
     open.onerror=()=>reject(open.error)
     open.onsuccess=()=>{
       const db=open.result,tx=db.transaction('accounts',value?'readwrite':'readonly'),store=tx.objectStore('accounts')
       const result=value?store.put(value,uid):store.get(uid)
       tx.oncomplete=()=>{db.close();resolve(result.result)}
       tx.onabort=()=>{db.close();reject(tx.error)}
     }
   })
 }
 const empty=()=>({rows:{},local:{},conflicts:{},cursor:0,origin:crypto.randomUUID()})
 let mirror=empty(),user='',running=null,retry=0,next=0,activeMeeting='',editing=false,generation=0
 const own=uid=>{if(!uid||!state.session||uid!==state.userId||uid!==user)throw Error('Sesión cambiada')}
 const list=kind=>Object.values(mirror.rows).filter(r=>r.kind===kind)
 const body=(kind,id)=>(mirror.local[kind+':'+id]||mirror.rows[kind+':'+id])?.body
 function diagnostics(error=''){
   const host=$('#history-diagnostic')
   const time=t=>t?new Intl.DateTimeFormat('es-BO',{timeZone:BOLIVIA_TZ,dateStyle:'short',timeStyle:'medium'}).format(t):'—'
   const conflicts=Object.keys(mirror.conflicts).length
   host.textContent=[navigator.onLine?'En línea':'Sin conexión',state.session?'Sesión activa':'Sin sesión',
    'Último intento '+time(mirror.attempt),'Última sincronización '+time(mirror.success),
    list('thread').length+' conversaciones · '+list('message').length+' mensajes · '+list('meeting').length+' reuniones',
    'Historial '+(error||((mirror.pending||conflicts||!mirror.success)?'pendiente':'sincronizado')),
    (mirror.pending||0)+' pendientes · '+conflicts+' conflictos'].join('\n')
 }
 async function exchange(uid){
   own(uid)
   const data=mirror,epoch=generation
   data.attempt=Date.now()
   diagnostics()
   const stored=(await conversationStore('list')).filter(c=>c.ownerId===uid)
   const rows=project(stored,data.origin)
   const dirty=[...rows.filter(r=>!(r.kind==='message'&&data.rows[key(r)])&&!same(r,data.rows[key(r)])),...Object.values(data.local)]
   data.pending=dirty.length
   await storage(uid,data)
   if(!navigator.onLine)throw Error('Sin conexión')
   for(let i=0;i<dirty.length;){
     const batch=[];let size=0
     while(i<dirty.length&&batch.length<25&&size<140000){
       const r=dirty[i++],k=key(r)
       if(data.conflicts[k])continue
       const item={...r,base:r.base??data.rows[k]?.rev??0}
       batch.push(item);size+=JSON.stringify(item).length
     }
     if(!batch.length)continue
     own(uid)
     const ack=await api('/rest/v1/rpc/nexo_history_write',{method:'POST',body:JSON.stringify({batch})})
     own(uid)
     for(const [index,r] of batch.entries()){
       const k=key(r),a=ack[index]
       if(!a||key(a)!==k)throw Error('Confirmación incompleta')
       if(a.ok){
         data.rows[k]={...r,rev:a.rev}
         if(same(data.local[k],r))delete data.local[k]
         data.pending--
       }else if(r.kind!=='action')data.conflicts[k]={local:r,rev:a.rev}
     }
     await storage(uid,data)
   }
   const incoming=[]
   let cursor=data.cursor,more=false,changed=false
   for(let n=0;n<12;n++){
     own(uid)
     const feed=await api('/rest/v1/nexo_history?select=kind,id,parent,body,rev,updated_at&order=rev.asc&limit=30&rev=gt.'+cursor)
     own(uid)
     for(const r of feed){incoming.push(r);cursor=Math.max(cursor,r.rev)}
     more=feed.length===30
     if(!more)break
   }
   if(more)data.pending++
   if(epoch!==generation||state.aiBusy){data.pending++;await storage(uid,data);return}
   const current=(await conversationStore('list')).filter(c=>c.ownerId===uid)
   own(uid)
   if(epoch!==generation||state.aiBusy){data.pending++;await storage(uid,data);return}
   const staged={...data,rows:{...data.rows}}
   for(const r of incoming){
     const k=key(r)
     if(!staged.rows[k]||staged.rows[k].rev<r.rev){staged.rows[k]=r;changed=true}
   }
   const before=new Map(current.map(c=>[c.id,JSON.stringify(c)]))
   const merged=merge(current,staged,uid)
   for(const c of merged){
     own(uid)
     if(epoch!==generation||state.aiBusy){data.pending++;break}
     if(before.get(c.id)!==JSON.stringify(c)){await conversationStore('put',c);changed=true}
   }
   own(uid)
   if(epoch!==generation||state.aiBusy){data.pending++;await storage(uid,data);return}
   data.rows=staged.rows;data.cursor=cursor
   if(!data.pending&&!Object.keys(data.conflicts).length)data.success=Date.now()
   await storage(uid,data)
   own(uid)
   if(changed&&epoch===generation&&!state.aiBusy){
     renderBoardList()
     state.conversations=merged
     state.conversation=merged.find(c=>c.id===state.conversation?.id)||merged[0]||null
     if(state.mobileView==='ai')renderAi()
     if(state.mobileView==='meetings'&&!editing&&!activeMeeting)renderMeetings()
   }
   diagnostics()
 }
 function sync(force=false){
   if(!user||!state.session||state.aiBusy||editing)return Promise.resolve(false)
   if(running)return running
   if(!force&&Date.now()<next)return Promise.resolve(false)
   const uid=user
   const task=async()=>{try{await exchange(uid);retry=0;next=0;return true}
     catch{if(user===uid){next=Date.now()+Math.min(300000,5000*2**Math.min(6,retry++));diagnostics('con error · reintento pendiente')}return false}}
   running=(navigator.locks?navigator.locks.request('nexo-history-'+uid,task):task()).finally(()=>{running=null})
   return running
 }
 function dirty(){generation++;if(user){mirror.pending=Math.max(1,mirror.pending||0);diagnostics()}}
 async function start(){
   const uid=state.userId
   if(!uid||!state.session)return
   const data=await storage(uid)
   if(state.userId!==uid||!state.session)return
   mirror=data||empty();user=uid;next=0;renderBoardList();diagnostics();void sync(true)
 }
 function reset(){
   generation++;user='';mirror=empty();activeMeeting='';editing=false
   state.conversation=null;state.conversations=[]
   for(const id of ['ai-conversations','ai-messages','history-meetings','history-diagnostic','ai-title','board-list'])$('#'+id)?.replaceChildren()
 }
 async function reserve(p){
   if(p.remote||p.status!=='pending'||state.aiBusy||!navigator.onLine)return false
   if(running)await running
   if(!await sync(true))return false
   const uid=user
   const claimed=await api('/rest/v1/rpc/nexo_history_claim',{method:'POST',body:JSON.stringify({action_id:p.id,origin_id:mirror.origin})})
   own(uid)
   if(!claimed)return false
   p.status='executing'
   const [r]=await api('/rest/v1/nexo_history?select=kind,id,parent,body,rev&kind=eq.action&id=eq.'+encodeURIComponent(p.id))
   own(uid)
   if(!r||r.body.status!=='executing')return false
   mirror.rows[key(r)]=r
   await storage(uid,mirror)
   return true
 }
 function proposal(p){
   const statuses={pending:'Pendiente en el dispositivo de origen',proposed:'Propuesta',executing:'En ejecución · comprobar resultado',executed:'Ejecutada',confirmed:'Confirmada',failed:'Fallida',cancelled:'Cancelada'}
   return '<section class="ai-proposal"><strong>'+escapeHtml(p.label||p.action)+'</strong><p>'+escapeHtml(statuses[p.status]||p.status)+'</p>'+
     (p.executions||[]).map(x=>'<small>'+escapeHtml(x.status)+' · '+escapeHtml(formatBolivia(x.createdAt))+'</small>').join('')+'</section>'
 }
 function card(tag,text,host,cls=''){
   const node=document.createElement(tag);node.className=cls;node.textContent=text;host.append(node);return node
 }
 // Membership comes from Desktop's assignments, never from meeting names.
 function drawerGroups(groups,meetings,assignment){
   const ordered=groups.slice().sort((a,b)=>a.body.position-b.body.position)
   const buckets=new Map(ordered.map(g=>[g.id,{id:g.id,name:g.body.name,items:[]}]))
   const loose={id:'',name:'Sin grupo',items:[]}
   const pending=[]
   for(const m of meetings.slice().sort((a,b)=>Date.parse(b.body.createdAt)-Date.parse(a.body.createdAt))){
     const a=assignment(m.id)
     if(!a){pending.push(m);continue}
     const bucket=a.groupId?buckets.get(a.groupId):loose
     if(bucket)bucket.items.push(m)
     else pending.push(m)
   }
   const sections=[...buckets.values()]
   if(loose.items.length)sections.push(loose)
   return {sections,pending}
 }
 function drawGroups(host,opened){
   card('div','GRUPOS DE REUNIONES',host,'drawer-section')
   const {sections,pending}=drawerGroups(list('group'),list('meeting'),id=>body('assignment',id))
   for(const g of sections){
     const box=card('details','',host,'drawer-meetings')
     box.dataset.groupId=g.id
     box.open=opened.has(g.id)
     const summary=card('summary','',box)
     card('span',g.name,summary)
     card('small',String(g.items.length),summary)
     for(const {id,body:m} of g.items){
       const button=card('button',body('name',id)?.title||'Reunión',box,'board-item')
       button.type='button'
       if(m.archived)card('small','Archivada',button)
       button.onclick=()=>{closeDrawer();setMobileView('meetings');void detail(id)}
     }
     if(!g.items.length)card('small','Sin reuniones',box)
   }
   if(pending.length||!sections.length)card('small',pending.length||!mirror.success?'Esperando sincronización de reuniones…':'Sin reuniones',host,'muted')
 }
 function meetingIds(){
   return new Set([...list('meeting').map(m=>m.id),...(state.workspace?.snapshot?.meetings||[]).map(m=>String(m.pageId||m.id))])
 }
 function renderMeetings(){
   activeMeeting='';editing=false
   const host=$('#history-meetings');host.replaceChildren()
   const filter=card('select','',host)
   filter.setAttribute('aria-label','Grupo de reuniones')
   filter.add(new Option('Todos los grupos',''))
   for(const g of list('group').sort((a,b)=>a.body.position-b.body.position))filter.add(new Option(g.body.name,g.id))
   const items=card('div','',host,'compact-list')
   function show(){
     items.replaceChildren()
     for(const {id,body:m} of list('meeting').sort((a,b)=>Date.parse(b.body.createdAt)-Date.parse(a.body.createdAt))){
       const group=body('assignment',id)?.groupId
       if(filter.value&&filter.value!==group)continue
       const button=card('button','',items)
       card('strong',body('name',id)?.title||'Reunión',button)
       card('small',[body('group',group)?.name,formatBolivia(m.createdAt),m.archived?'Archivada':''].filter(Boolean).join(' · '),button)
       button.onclick=()=>void detail(id)
     }
     if(!items.childElementCount)card('p','Sin reuniones disponibles en este grupo.',items)
   }
   filter.onchange=show;show()
 }
 async function section(id,descriptor){
   const parts=[]
   for(let i=0;i<descriptor.parts;i++){
     const part=body('section',id+':'+descriptor.type+':'+i)
     if(!part)return null
     parts.push(part.text)
   }
   const text=parts.join('')
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),x=>x.toString(16).padStart(2,'0')).join('')
   return hash===descriptor.hash?text:null
 }
 async function detail(id){
   activeMeeting=id;editing=false
   const host=$('#history-meetings'),m=body('meeting',id),title=body('name',id),assignment=body('assignment',id)
   host.replaceChildren()
   card('button','← Historial',host,'secondary').onclick=renderMeetings
   card('h3',title?.title||'Reunión',host)
   card('p',[formatBolivia(m.createdAt),body('group',assignment?.groupId)?.name,m.status,m.hasAudio?'Audio en Desktop':''].filter(Boolean).join(' · '),host,'muted')
   if(m.attendees?.length)card('p',m.attendees.join(', '),host)
   for(const [speaker,v] of Object.entries(m.speakers||{}))if(v.name)card('p',speaker+' · '+v.name,host)
   if(!m.archived&&title&&assignment){
     const edit=card('details','',host)
     card('summary','Editar título y grupo',edit)
     const input=card('input','',edit),group=card('select','',edit)
     input.value=title.title.replace(/\s*\|\s*\d{2}\/\d{2}\/\d{4}.*$/,'');input.maxLength=280
     input.setAttribute('aria-label','Título');group.setAttribute('aria-label','Grupo manual')
     group.add(new Option('Mantener grupo',''))
     for(const g of list('group').filter(x=>x.body.kind==='custom'))group.add(new Option(g.body.name,g.id))
     const initial=input.value
     const bases=Object.fromEntries(['name','assignment'].map(k=>[k,mirror.rows[k+':'+id].rev]))
     card('button','Guardar cambios',edit,'primary').onclick=async()=>{
       if(!input.value.trim())return
       const date=new Intl.DateTimeFormat('es-GB',{timeZone:BOLIVIA_TZ}).format(new Date(m.createdAt))
       function queue(kind,value){
         const k=kind+':'+id
         mirror.local[k]={kind,id,parent:id,body:value,base:bases[kind]}
       }
       if(input.value.trim()!==initial)queue('name',{title:input.value.trim()+' | '+date})
       if(group.value)queue('assignment',{manual:true,groupId:group.value})
       dirty();renderBoardList();await storage(user,mirror);await detail(id);void sync(true)
     }
   }
   const labels={notes:'Resumen e informes',transcript:'Transcripción',segments:'Segmentos y tiempos'}
   for(const d of m.sections){
     if(!d.parts)continue
     const box=card('details','',host);card('summary',labels[d.type],box)
     box.ontoggle=async()=>{
       if(!box.open||box.childElementCount>1)return
       const content=card('div','Cargando…',box)
       const value=await section(id,d)
       if(value===null){content.textContent='Sincronización incompleta. Vuelve a abrir la reunión tras actualizar.';return}
       content.replaceChildren()
       if(d.type==='transcript'){
         const chars=Array.from(value)
         let offset=0
         const more=card('button','Ver más',content,'secondary')
         more.onclick=()=>{
           const p=document.createElement('p');p.textContent=chars.slice(offset,offset+6000).join('')
           content.insertBefore(p,more);offset+=6000;more.hidden=offset>=chars.length
         };more.click()
       }else if(d.type==='notes'){
         for(const b of JSON.parse(value))card(b.type==='heading'?'h4':'p',b.text,content)
       }else for(const part of JSON.parse(value))for(const s of part.segments)card('p',[s.start,s.end,s.speaker,s.text].filter(v=>v!=null).join(' · '),content)
     }
   }
   const tasks=card('details','',host);card('summary','Compromisos ('+m.tasks.length+')',tasks)
   for(const t of m.tasks){
     card('h4',t.title,tasks);card('p',[t.description,t.responsible,t.dueDate].filter(Boolean).join(' · '),tasks)
     const matches=t.linkedCardId?allCards().filter(x=>x.id===t.linkedCardId):[]
     if(matches.length!==1)continue
     const linked=matches[0],board=boardById(linked._boardId)
     const column=board.snapshot.boardColumns?.find(c=>c.id===linked.columnId)
     const button=card('button',[linked.title,board.title,column?.name,linked.responsible,linked.dueDate].filter(Boolean).join(' · '),tasks,'secondary')
     button.onclick=()=>{state.board=board;state.role=board.myRole;state.view='board';setMobileView('boards');openTask(board.snapshot.boardCards.find(c=>c.id===linked.id))}
   }
 }
 function install(){
   $('#history-retry').onclick=()=>void sync(true)
   $('#history-open').onclick=()=>{setMobileView('meetings');renderMeetings();void sync(true)}
   window.addEventListener('online',()=>void sync(true))
   window.addEventListener('focus',()=>void sync())
   document.addEventListener('visibilitychange',()=>{if(!document.hidden)void sync()})
   setInterval(()=>{if(!document.hidden)void sync()},20000)
 }
 return {reportMeetings:()=>list('meeting').map(m=>({...m.body,pageId:m.id,title:body('name',m.id)?.title||'Reunión'})),start,install,reset,sync,dirty,reserve,proposal,project,merge,section,drawGroups,drawerGroups,meetingIds}
})()
