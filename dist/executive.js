// Executive report • uses the signed-in workspace, never a local PC endpoint.
const Executive432=(()=>{
 const domain=globalThis.ExecutiveDomain
 const labels={total:'Total',active:'Activas',overdue:'Vencidas',pending:'Sin empezar',progress:'En curso',completed:'Completadas',archived:'Archivadas',dueSoon:'Próximos 7 días',urgentPending:'Urgentes activas',highOverdue:'Vencidas altas o urgentes',withoutOwner:'Sin responsable',completionRate:'Cumplimiento',overdueRate:'Tasa de atraso',estimatedHours:'Horas estimadas',activeEstimatedHours:'Horas activas'}
 const dimensions={boardIds:'Tablero o subtablero',areas:'Área',people:'Responsable',priorities:'Prioridad',statuses:'Estado',types:'Tipo'}
 const fields={priority:'Prioridad',dueDate:'Vencimiento',responsible:'Responsable'}
 const display=(k,v)=>facets[k]?.[v]|| (k==='statuses'?domain.DASHBOARD_STATUS[v]||v:k==='boardIds'?all?.dashboard.options.boards.find(b=>b.id===v)?.path||v:v)
 const blank=()=>({reports:{},actions:{},alertReceipts:{},cursor:0})
 let effectiveRules,alertResult=null
 let alertFilters={},lastAttempt=0,renderedAlertScope='',alertAdapter=null,alertScope='',alertBusy=false
 const alertSelection=createAlertSelection()
 let uid='',db=blank(),all,view,filters={},tab='summary',focused='',detail=null,syncing=false,generating=false,editor,checked=0,syncError='',aiError='',exportError='',deciding=false
 const own=id=>Boolean(id&&state.userId===id&&uid===id&&state.session)
 const root=()=>document.getElementById('exec-body')
 const el=(host,tag,text='',cls='')=>{const item=document.createElement(tag);item.className=cls;item.textContent=text;host.append(item);return item}
 function button(host,label,fn,cls='secondary'){
   const b=el(host,'button',label,cls);b.type='button';b.onclick=fn;return b
 }
 function cache(id,value){
  return new Promise((resolve,reject)=>{
   const open=indexedDB.open('nexo-reports-432',1)
   open.onupgradeneeded=()=>open.result.createObjectStore('owners')
   open.onerror=()=>reject(open.error)
   open.onsuccess=()=>{
    const connection=open.result,tx=connection.transaction('owners',value?'readwrite':'readonly'),store=tx.objectStore('owners')
    const op=value?store.put(value,id):store.get(id)
    tx.onabort=()=>reject(tx.error)
    tx.oncomplete=()=>{connection.close();resolve(op.result)}
   }
  })
 }
 const when=n=>n?new Date(n).toLocaleString('es-BO',{timeZone:'America/La_Paz'}):'—'
 function diagnostic(){
  const node=$('#exec-diagnostic')
  if(!node)return
  node.textContent=[navigator.onLine?'En línea':'Sin conexión','Indicadores · '+when(checked),'Historial · '+when(db.success),
    'Último intento · '+when(lastAttempt),'Remotos verificados · '+(db.remote??'Sin verificar')+' · Solicitudes pendientes '+Number(!!db.pending),Object.keys(db.reports).length+' informes locales · '+(syncing?'Actualizando':syncError||(!checked?'Pendiente':'Último corte guardado')),
    'IA · '+(generating?'Generando':db.pending?'Solicitud por verificar':aiError||'Disponible con conexión'),'Exportación · '+(exportError||'Local')].join('\n')
 }
 // A single selection controller for individual and bulk actions. The adapter
 // must call the existing authorized, concurrency-checked individual service.
 // Never rewrite the Desktop-owned rules snapshot from this client.
 function createAlertSelection(){
   let scope='',eligible=new Map(),chosen=new Set()
   function update(nextScope,rows){
     if(scope!==nextScope){chosen.clear();scope=nextScope}
     eligible=new Map(rows.map(row=>[row.key,row]))
     for(const key of chosen)if(!eligible.has(key))chosen.delete(key)
   }
   function toggle(key,checked){if(!eligible.has(key))return;checked?chosen.add(key):chosen.delete(key)}
   function all(checked){chosen=checked?new Set(eligible.keys()):new Set()}
   const list=()=>[...chosen].map(key=>eligible.get(key)).filter(Boolean)
   return {update,toggle,all,list,has:key=>chosen.has(key),remove:key=>chosen.delete(key),count:()=>chosen.size,total:()=>eligible.size,reset:()=>{scope='';eligible.clear();chosen.clear()}}
 }
 async function applyAlertBatch(rows,action,adapter,stillAuthorized=()=>true){
   const succeeded=[],failed=[],seen=new Set(),reasons=new Set()
   for(const row of rows){
     if(seen.has(row.key))continue;seen.add(row.key)
     try{
       if(!stillAuthorized()||!adapter.can(row,action))throw Error('No disponible')
       // The adapter must reconcile an ambiguous transport response before retrying
       // and return an explicit persisted acknowledgement, not a generic HTTP OK.
       const ack=await adapter.execute(row,action)
       if(!stillAuthorized()||ack?.key!==row.key||ack?.action!==action||ack?.persisted!==true)throw Error('Sin confirmar')
       succeeded.push(row.key)
     }catch(error){failed.push(row.key);reasons.add(error.message||'Sin confirmar')}
   }
   return {succeeded,failed,reasons:[...reasons]}
 }
 function reset(){
   uid='';db=blank();checked=0;alertFilters={};lastAttempt=0;renderedAlertScope='';all=view=detail=editor=null;tab='summary';filters={};focused=syncError=aiError=exportError=''
   syncing=generating=deciding=alertBusy=false;alertSelection.reset();alertScope='';alertAdapter=alertResult=effectiveRules=null;root()?.replaceChildren();$('#exec-diagnostic')?.replaceChildren()
 }
 function ingestAlert(record){
   if(!NexoAlertDecisions.valid(record))throw Error('Recibo de alerta inválido')
   if((db.alertReceipts[record.id]?.rev||0)<record.rev)db.alertReceipts[record.id]=record
 }
 function compute(){
   if(!own(uid)||!state.workspace)return
   effectiveRules=NexoAlertDecisions.merge(db.rules,Object.values(db.alertReceipts))
   const args={uid,boards:state.boards,pages:state.workspace.snapshot?.pages||[],meetings:History431.reportMeetings(),rules:effectiveRules,at:new Date().toISOString()}
   all=domain.calculate(args)
   view=Object.keys(filters).length?domain.calculate({...args,filters}):all
 }
 // Repair missing IDs even when an older client advanced its cursor past them.
 async function reconcile(id,repair){
   const ingest=rows=>{
    if(!own(id))throw Error()
    for(const r of [...rows].sort((a,b)=>a.rev-b.rev)){
      if(r.kind==='report'){
       if(r.body?.id!==r.id||!r.body.snapshot?.indicators||!Array.isArray(r.body.actions))throw Error()
       db.reports[r.id]=r.body
      }
      if(r.kind==='action')db.actions[r.id]=r.body
      if(r.kind==='alert')ingestAlert(r)
      if(r.kind==='rules'&&r.rev>=(db.ruleRev||0)){db.rules=r.body;db.ruleRev=r.rev}
      db.cursor=Math.max(db.cursor,r.rev)
    }
   }
   const base='/rest/v1/nexo_reports?kind=in.(rules,report,action,alert)&order=rev.asc'
   if(repair||!db.verified){
    let cursor=0,total=0
    for(;;){
     const index=await api(base+'&select=id,kind,rev&limit=500&rev=gt.'+cursor)
     if(!own(id))return
     total+=index.filter(r=>r.kind==='report').length
     const missing=index.filter(r=>r.kind==='rules'?r.rev!==(db.ruleRev||0):r.kind==='alert'?r.rev!==db.alertReceipts[r.id]?.rev:r.kind==='report'?!db.reports[r.id]:!db.actions[r.id])
     while(missing.length){
       const want=missing.splice(0,8)
       const rows=await api(base+'&select=id,body,kind,rev&rev=in.('+want.map(r=>r.rev).join(',')+')')
       if(rows.length!==want.length)throw Error()
       ingest(rows)
     }
     if(index.length<500)break
     cursor=index.at(-1).rev
    }
    db.remote=total;db.verified=true
   }
   for(;;){
    const records=await api(base+'&select=id,body,kind,rev&limit=8&rev=gt.'+db.cursor)
    ingest(records)
    if(records.length<8)break
   }
   if(db.reports[db.pending]){delete db.pending;aiError=''}
   db.success=Date.now()
   await cache(id,db)
 }
 async function refreshData(reload=true,repair=true){
  if(syncing||alertBusy||!state.session||!state.userId)return
  const id=state.userId
  if(uid!==id){
   reset();uid=id
   const adapter=NexoAlertDecisions.adapter(id,()=>own(id)&&alertAdapter===adapter,api,ingestAlert)
   alertAdapter=adapter
  }
  syncing=true;lastAttempt=Date.now();diagnostic()
  try{
   if(!db.loaded){
    const copy=await cache(id)
    if(!own(id))return
    db=copy||blank();db.loaded=true;db.alertReceipts??={}
   }
   compute();render()
   if(!navigator.onLine)throw Error()
   await reconcile(id,repair)
   if(!own(id))return
   if(reload){
    const current=await api('/rest/v1/nexo_shared_boards?select=id,version,nexo_board_members!inner(user_id)&nexo_board_members.user_id=eq.'+id)
    const spaces=await api('/rest/v1/nexo_workspaces?select=version&user_id=eq.'+id)
    if(!own(id))return
    if(!state.workspace||!spaces[0]||spaces[0].version!==state.workspace.version||current.some(r=>!boardById(r.id)&&state.workspace.snapshot.pages.some(p=>p.id===r.id&&!isTrash(p)))||state.boards.some(b=>!current.some(r=>r.id===b.id&&r.version===b.version)))await loadBoards()
   }
   if(!own(id))return
   const verified=Boolean(state.workspace&&await History431.sync(true))
   checked=verified?Date.now():0;syncError=verified?'':'Tableros o reuniones pendientes'
  }catch{if(own(id))syncError='Actualización pendiente · Reintentar'}
  finally{if(own(id)){syncing=false;compute();render();diagnostic()}}
 }
 const ready=()=>own(uid)&&navigator.onLine&&checked&&!syncError&&!syncing&&!view?.repeated.length
 function selectedText(){
   return Object.entries(tab==='alerts'?{...filters,...alertFilters}:filters).flatMap(([k,arr])=>Array.isArray(arr)?arr.map(v=>display(k,v)):arr?[arr]:[]).join(' · ')
 }
 function filterUI(host){
   const section=el(host,'details','','ex-filters'),title=selectedText()
   el(section,'summary',title?'Filtros · '+title:'Filtros · Todos los tableros')
   const form=el(section,'form'),options=all.dashboard.options
   const keys=tab==='alerts'?{alertTypes:'Categoría de alerta',importance:'Importancia',states:'Estado de alerta',...dimensions,statuses:'Estado de tarea',types:'Tipo de tarea'}:dimensions
   if(tab==='alerts')el(form,'small','El período filtra la detección de la alerta, como en Desktop.')
   for(const [k,name] of Object.entries(keys)){
    const list=facets[k]?Object.keys(facets[k]):k==='boardIds'?options.boards.map(b=>b.id):k==='priorities'?options.priorities:k==='statuses'?Object.keys(domain.DASHBOARD_STATUS):options[k]
    if(!list.length)continue
    const box=el(form,'details')
    el(box,'summary',name+((alertFilters[k]||filters[k])?.length?' ('+(alertFilters[k]||filters[k]).length+')':''))
    for(const v of list){
      const label=el(box,'label'),input=el(label,'input')
      input.type='checkbox';input.name=k;input.value=v;input.checked=!!(alertFilters[k]||filters[k])?.includes(v)
      el(label,'span',display(k,v))
    }
   }
   el(form,'small','Cada tablero se selecciona por separado, incluidos los subtableros.')
   const dates=el(form,'div','','ex-grid')
   for(const key of ['from','to']){
     const input=el(el(dates,'label',key==='from'?'Desde':'Hasta'),'input')
     input.name=key;input.type='date';input.value=filters[key]||''
   }
   const buttons=el(form,'div','','ex-row')
   button(buttons,'Limpiar',()=>{if(alertBusy)return;filters={};alertFilters={};detail=null;focused='';compute();render()})
   el(buttons,'button','Aplicar','primary').type='submit'
   form.onsubmit=e=>{
     e.preventDefault()
     if(alertBusy)return
     const values=new FormData(form),f={}
     for(const k in dimensions)if(values.has(k))f[k]=values.getAll(k)
     for(const k of ['from','to'])if(values.get(k))f[k]=values.get(k)
     if(f.from&&f.to&&f.from>f.to)return toast('Revisa las fechas')
     if(tab==='alerts')alertFilters=Object.fromEntries(Object.keys(facets).filter(k=>values.has(k)).map(k=>[k,values.getAll(k)]))
     filters=f;focused='';detail=null;compute();render()
   }
 }
 function taskList(host,entries){
  if(!entries.length)el(host,'p','Sin registros para estos filtros.','muted')
  let at=0
  function more(){
   for(const {task:t,reasons} of entries.slice(at,at+30)){
     const item=button(host,'',()=>edit(t),'ex-task')
     if(reasons?.length)el(item,'small',reasons.join(' · '),'ex-reason')
     el(item,'strong',t.title)
     el(item,'span',[t.status,t.priority,t.dueDate||'Sin fecha'].join(' · '))
     el(item,'small',[t.responsible,t.area,t.boardPath].filter(Boolean).join(' · '))
   }
   at+=30
   if(at<entries.length){const b=button(host,'Ver más',()=>{b.remove();more()})}
  }
  more()
 }
 function edit(t){
   if(alertBusy)return
   const board=boardById(t.pageId),card=board?.snapshot.boardCards.find(c=>c.id===t.id&&c.pageId===t.pageId)
   if(!card||!ready()||card.updatedAt!==t.updatedAt)return toast('Actualiza el informe antes de editar.')
   if(board.myRole==='viewer')return toast('Solo lectura en este tablero')
   state.board=board;state.role=board.myRole
   openTask(card)
   const status=$('#task-status')
   if(!Array.from(status.options).some(o=>o.value===card.columnId))status.add(new Option(t.status,card.columnId,true,true))
   editor={id:t.id,version:board.version,source:board.id,initial:readTaskDraft(),scope:alertScope,
     position:tab==='alerts'?captureAlertPosition(root()):null}
   $('#delete-task').classList.add('hidden')
 }
 function draft(values,target){
   if(!editor||values.id!==editor.id)return values
   if(boardById(editor.source)?.version!==editor.version)throw Error('La tarea cambió. Cancela y vuelve a abrir.')
   const patch={id:values.id}
   for(const key in values)if(values[key]!==editor.initial[key])patch[key]=values[key]
   if(target!==editor.source){patch.columnId=values.columnId;editor.destinationVersion=Number(boardById(target)?.version)+1}
   return patch
 }
 function assertVersion(board,latest){
   if(editor&&latest.version!==(board===editor.source?editor.version:editor.destinationVersion))throw Error('El tablero cambió. Cancela y vuelve a abrir.')
 }
 function summary(host){
  const {kpis,tasks,groups}=view.dashboard,active=t=>!['archived','done'].includes(t.statusKey)
  const matches={total:()=>true,active,overdue:t=>t.isOverdue,pending:t=>t.statusKey==='pending',progress:t=>t.statusKey==='progress',completed:t=>t.statusKey==='done',archived:t=>t.statusKey==='archived',dueSoon:t=>t.dueSoon,urgentPending:t=>active(t)&&t.priority==='Urgente',highOverdue:t=>t.isOverdue&&['Urgente','Alta'].includes(t.priority),withoutOwner:t=>!t.responsible?.trim()}
  if(detail){
    button(host,'‹ Resumen',()=>{detail=null;render()})
    const rows=tasks.filter(detail.match)
    el(host,'h3',detail.name+' · '+rows.length);taskList(host,rows.map(task=>({task})));return
  }
  if(!tasks.length){el(host,'p','No hay tareas en este alcance. Prueba otros filtros.','muted');return}
  const hero=el(host,'div','','ex-hero')
  el(hero,'small','CUMPLIMIENTO')
  el(hero,'strong',kpis.completionRate+' %')
  el(hero,'span',kpis.completed+' de '+(kpis.total-kpis.archived)+' tareas no archivadas · '+kpis.overdueRate+' % de activas vencidas')
  const grid=el(host,'div','','ex-grid')
  for(const [k,match] of Object.entries(matches)){
    const tile=button(grid,'',()=>{detail={name:labels[k],match};render()},'ex-kpi '+(k==='overdue'?'ex-warn':''))
    el(tile,'strong',String(kpis[k]));el(tile,'span',labels[k])
  }
  el(host,'p',kpis.activeEstimatedHours+' h activas · '+kpis.estimatedHours+' h estimadas en total','muted')
  el(host,'h3','Distribución')
  for(const [name,field,key] of [['Prioridad','priority','priorities'],['Estado','status','statuses'],['Responsable','responsible','people'],['Área','area','areas'],['Tipo','taskType','types'],['Tablero','pageId','boards']]){
   const box=el(host,'details','','ex-group');el(box,'summary',name)
   const items=key==='boards'?view.dashboard.options.boards.map(b=>({name:b.id,count:tasks.filter(t=>t.pageId===b.id).length})).filter(x=>x.count):groups[key]
   for(const row of items){
     const title=key==='boards'?display('boardIds',row.name):row.name
     const b=button(box,'',()=>{detail={name:title,match:t=>(String(t[field]||'').trim()||'Sin definir')===row.name};render()},'ex-bar')
     b.style.setProperty('--share',100*row.count/tasks.length+'%')
     el(b,'span',title);el(b,'b',String(row.count))
   }
  }
 }
 // The desktop list filters alerts by their detection date and associated records,
 // independently from the dashboard's due/start/creation period.
 const facets={alertTypes:{overdue:'Tarea vencida',due_soon:'Próximo vencimiento',stale:'Sin avances',old_task:'Antigua · historial insuficiente',capacity:'Capacidad',quality:'Calidad de información',commitment:'Compromiso',daily_summary:'Resumen diario',weekly_summary:'Resumen semanal'},importance:{critical:'Crítica',preventive:'Preventiva',informative:'Informativa'},states:{pending:'Pendiente',reviewed:'Revisada',snoozed:'Pospuesta',dismissed:'Descartada'}}
 function alertRows(source,rules={},f={},selected=[]){
   const meta=new Map(rules.states||[]),ids=new Set(selected.map(t=>t.id))
   const rank={critical:0,preventive:1,informative:2}
   const allows=(k,x)=>!f[k]?.length||f[k].includes(x)
   return [...source,...(rules.summaries||[])].map(a=>{
    const old=meta.get(a.key)
    const matches=old&&old.importance===a.importance&&old.state===a.state&&old.condition===JSON.stringify(a.condition)
    return {...a,decisionId:matches?old.decisionId:undefined,detectedAt:old?.detectedAt||'',ordinal:old?.ordinal??Number.MAX_SAFE_INTEGER}
   }).filter(a=>{
    const date=a.detectedAt.slice(0,10)
    if(a.state==='resolved'||!allows('alertTypes',a.type)||!allows('importance',a.importance)||!allows('states',a.state))return false
    if((f.from&&date<f.from)||(f.to&&(!date||date>f.to)))return false
    if(f.areas?.length&&!a.records.some(r=>allows('areas',r.area)))return false
    if(f.people?.length&&!a.records.some(r=>allows('people',r.responsible)))return false
    if(f.boardIds?.length&&!a.records.some(r=>allows('boardIds',r.pageId)||allows('boardIds',r.boardId)))return false
    if((f.statuses?.length||f.priorities?.length||f.types?.length)&&!a.records.some(r=>ids.has(r.kind==='task'?r.id:r.cardId)))return false
    return true
   }).sort((a,b)=>rank[a.importance]-rank[b.importance]||b.updatedAt.localeCompare(a.updatedAt)||a.ordinal-b.ordinal)
 }
 const alertActions=[['reviewed','Marcar revisadas','Marcar revisada'],['snoozed','Posponer 1 día','Posponer 1 día'],['dismissed','Descartar','Descartar']]
 function enableAlertActions(adapter){
   if(adapter!==null&&(typeof adapter?.can!=='function'||typeof adapter?.execute!=='function'))throw Error('Invalid alert adapter')
   if(alertBusy)throw Error('Alert action in progress')
   alertAdapter=adapter;alertSelection.reset();alertScope='';render()
 }
 async function manageAlerts(rows,action){
   if(alertBusy||!ready()||!alertAdapter||!rows.length)return
   const owner=uid,adapter=alertAdapter,scope=alertScope
   const targets=rows.filter(row=>adapter.can(row,action))
   if(!targets.length)return
   if(action==='dismissed'&&!window.confirm('¿Descartar '+targets.length+(targets.length===1?' alerta?':' alertas?')+' Se conservarán las tareas.'))return
   alertBusy=true;alertResult=null;render()
   const valid=()=>own(owner)&&alertAdapter===adapter&&alertScope===scope&&navigator.onLine
   const result=await applyAlertBatch(targets,action,adapter,valid)
   if(!own(owner)||alertAdapter!==adapter)return
   for(const key of result.succeeded)alertSelection.remove(key)
   for(const key of result.failed)alertSelection.toggle(key,true)
   const failed=new Set(result.failed)
   const message=result.succeeded.length+' confirmadas · '+failed.size+' sin confirmar'
   alertResult=failed.size?{scope,action,message:message+'. '+result.reasons.join('. '),retry:targets.filter(row=>failed.has(row.key))}:null
   // Refresh only the report stream. A receipt does not change boards or meetings.
   // Keep the controls locked until reconciliation and the IndexedDB write finish.
   let warning=''
   try{await reconcile(owner,false)}
   catch{
     if(!own(owner)||alertAdapter!==adapter)return
     warning=' · Sincronización pendiente'
     try{await cache(owner,db)}catch{warning=' · Copia local pendiente'}
   }
   if(!own(owner)||alertAdapter!==adapter)return
   alertBusy=false
   const affected=result.succeeded.length?new Set(targets.map(row=>row.key)):null
   compute();render(affected);diagnostic();toast(message+warning)
 }
 function alertToolbar(host,shown){
   const adapter=alertAdapter,scope=JSON.stringify([uid,filters,alertFilters])
   if(alertResult?.scope!==scope)alertResult=null
   alertScope=scope;alertSelection.update(scope,shown.filter(row=>alertActions.some(([action])=>adapter.can(row,action))))
   const bar=el(host,'div','','ex-alert-toolbar'),header=el(bar,'div','','ex-row')
   const label=el(header,'label','','ex-alert-check'),all=el(label,'input');all.type='checkbox';el(label,'span','Seleccionar todas')
   const counter=el(header,'small');counter.setAttribute('aria-live','polite')
   const actions=el(bar,'div','','ex-alert-actions'),controls=alertActions.map(([action,title])=>[action,title,button(actions,title,()=>void manageAlerts(alertSelection.list(),action))])
   const clear=button(actions,'Limpiar',()=>{alertSelection.all(false);alertResult=null;notice?.remove();retryButton=null;sync()})
   clear.setAttribute('aria-label','Limpiar selección')
   const notice=alertResult?el(bar,'div','','ex-alert-notice'):null
   let retryButton,retryRows=[]
   if(notice){
     el(notice,'small',alertResult.message).setAttribute('role','status')
     retryButton=button(notice,'Reintentar fallidas',()=>void manageAlerts(retryRows,alertResult.action))
   }
   const checkboxes=new Map()
   function sync(){
     const count=alertSelection.count(),total=alertSelection.total(),selected=alertSelection.list()
     all.checked=total>0&&count===total;all.indeterminate=count>0&&count<total;all.disabled=alertBusy||!total
     counter.textContent=alertBusy?'Guardando…':count+' de '+total+' seleccionadas';clear.disabled=alertBusy||(!count&&!alertResult)
     if(retryButton){
       const failed=new Map(alertResult.retry.map(row=>[row.key,row.decisionId]))
       retryRows=selected.filter(row=>failed.has(row.key)&&failed.get(row.key)===row.decisionId&&adapter.can(row,alertResult.action))
       retryButton.disabled=alertBusy||!ready()||!retryRows.length
       retryButton.textContent='Reintentar fallidas ('+retryRows.length+')'
     }
     for(const [key,input] of checkboxes)input.checked=alertSelection.has(key)
     for(const [action,title,b] of controls){const n=selected.filter(row=>adapter.can(row,action)).length;b.textContent=n?title+' ('+n+')':title;b.disabled=alertBusy||!ready()||!n}
   }
   all.onchange=()=>{alertSelection.all(all.checked);sync()}
   sync()
   return (item,row)=>{
     if(!alertActions.some(([action])=>adapter.can(row,action))){
       el(item,'small','Pendiente de sincronizar con NEXO Desktop.','muted');return
     }
     const footer=el(item,'div','','ex-alert-individual'),label=el(footer,'label','','ex-alert-check'),input=el(label,'input')
     input.type='checkbox';input.checked=alertSelection.has(row.key);input.disabled=alertBusy;el(label,'span','Seleccionar alerta')
     input.setAttribute('aria-label','Seleccionar alerta: '+row.description);checkboxes.set(row.key,input)
     input.onchange=()=>{alertSelection.toggle(row.key,input.checked);sync()}
     for(const [action,,title] of alertActions)if(adapter.can(row,action))button(footer,title,()=>void manageAlerts([row],action),'secondary ex-'+action).disabled=alertBusy||!ready()
   }
 }
 function alerts(host){
   const tasks=new Map(all.dashboard.tasks.map(t=>[t.id,t]))
   const selected=all.dashboard.tasks.filter(t=>(!filters.statuses?.length||filters.statuses.includes(t.statusKey))&&(!filters.priorities?.length||filters.priorities.includes(t.priority))&&(!filters.types?.length||filters.types.includes(t.taskType)))
   const shown=alertRows(all.alerts,effectiveRules,{...filters,...alertFilters},selected)
   const unique=new Set(shown.flatMap(a=>a.records.filter(r=>r.kind==='task').map(r=>r.id)))
   const pending=[...all.alerts,...(effectiveRules?.summaries||[])].filter(a=>a.state==='pending')
   el(host,'h3',pending.length+' pendientes en total')
   el(host,'small',['critical','preventive','informative'].map((k,i)=>['Críticas','Preventivas','Informativas'][i]+' '+pending.filter(a=>a.importance===k).length).join(' · '))
   el(host,'strong',shown.length+' alertas visibles · '+unique.size+' tareas únicas')
   const counts=el(host,'details','','ex-group')
   el(counts,'summary','Por categoría y estado')
   for(const [k,label] of Object.entries(facets.alertTypes)){
     const rows=shown.filter(a=>a.type===k)
     if(rows.length)el(counts,'p',label+' · '+rows.length+' ('+rows.filter(a=>a.state==='pending').length+' pendientes)')
   }
   const addControls=alertAdapter?alertToolbar(host,shown):null
   if(!shown.length)el(host,'p','No hay alertas que coincidan con los filtros.','muted')
   for(const a of shown){
     const item=el(host,'article','','ex-alert-item');item.dataset.alertKey=a.key
     const first=a.records[0],task=first?.kind==='task'?tasks.get(first.id):null
     const box=task?button(item,'',()=>edit(task),'ex-task'):el(item,'section','','ex-task')
     el(box,'small',[facets.importance[a.importance],facets.alertTypes[a.type],facets.states[a.state]].join(' · '),'ex-reason')
     el(box,'strong',task?.title||first?.taskTitle||first?.title||facets.alertTypes[a.type])
     el(box,'span',a.description,'ex-description')
     if(task)el(box,'span',[task.status,task.priority,task.dueDate||'Sin fecha'].join(' · '))
     if(first)el(box,'small',[first.responsible,first.area,first.board].filter(Boolean).join(' · '))
     if(a.detectedAt)el(box,'small','Detectada · '+when(a.detectedAt))
     addControls?.(item,a)
     if(a.records.length>1){
       const more=el(item,'details','','ex-group');el(more,'summary',a.records.length+' registros asociados')
       taskList(more,a.records.filter(r=>r.kind==='task'&&tasks.has(r.id)).map(r=>({task:tasks.get(r.id)})))
     }
   }
 }
 async function generate(){
   if(!ready()||generating||!own(uid))return
   const owner=uid,id=crypto.randomUUID(),selected=structuredClone(filters)
   generating=true;aiError='';db.pending=id;render();diagnostic()
   try{
    await cache(owner,db)
    if(!own(owner))return
    const report=await api('/functions/v1/nexo-executive',{method:'POST',body:JSON.stringify({id,filters:selected})})
    if(!own(owner)||report.id!==id||!report.snapshot)throw Error()
    db.reports[id]=report;focused=id;delete db.pending
    await cache(owner,db)
   }catch{if(own(owner))aiError='No se pudo confirmar la generación. Revisa el historial antes de solicitar otro informe.'}
   finally{if(own(owner)){generating=false;render();diagnostic()}}
 }
 async function decide(report,a,decision,value){
   if(!own(uid)||!ready()||deciding||db.actions[a.id])return
   if(decision==='executed'&&(!value.trim()||value===a.current))return toast('Revisa el cambio propuesto.')
   const owner=uid
   deciding=true
   try{
    const ack=await api('/rest/v1/rpc/nexo_report_decide',{method:'POST',body:JSON.stringify({report_id:report.id,action_id:a.id,decision,proposed:value})})
    if(!own(owner))return
    db.actions[a.id]=ack;await cache(owner,db)
    toast(ack.status==='executed'?'Cambio confirmado':'Propuesta cancelada')
   }catch{if(own(owner))toast('No se pudo confirmar. Revisa la tarea y su versión.')}
   finally{if(own(owner)){deciding=false;await refreshData()}}
 }
 function suggestion(host,r,a){
   const box=el(host,'section','','ex-card'),ack=db.actions[a.id]
   el(box,'strong',a.title)
   el(box,'p',a.reason)
   el(box,'small',fields[a.field]+' al generar · '+(a.current||'Sin definir')+' → '+a.value)
   if(ack){
     el(box,'p',(ack.status==='executed'?'Ejecutada · '+ack.value:'Cancelada')+' · '+when(ack.at));return
   }
   const board=boardById(a.boardId),task=board?.snapshot.boardCards.find(t=>t.id===a.taskId&&t.pageId===a.boardId)
   const valid=task&&board.myRole!=='viewer'&&board.version===a.version&&task.updatedAt===a.updatedAt
   if(!valid)el(box,'p','La tarea, el tablero o los permisos cambiaron. Revisa la versión actual antes de proponer otro cambio.')
   let input
   if(valid){
     const label=el(box,'label','Nuevo valor · '+fields[a.field])
     input=el(label,a.field==='priority'?'select':'input')
     if(a.field==='priority')for(const p of ['Urgente','Alta','Media','Baja','Sin definir'])el(input,'option',p)
     else{input.type=a.field==='dueDate'?'date':'text';input.maxLength=140}
     input.value=a.value
   }
   const row=el(box,'div','','ex-row')
   button(row,'Cancelar',()=>decide(r,a,'cancelled','')).disabled=!ready()
   if(valid)button(row,'Confirmar',()=>decide(r,a,'executed',input.value),'primary').disabled=!ready()
 }
 function exportsUI(host,r){
   const box=el(host,'details','','ex-group')
   el(box,'summary','Exportar o compartir')
   const select=el(box,'select');select.setAttribute('aria-label','Formato')
   for(const [key,title] of [['pdf','PDF'],['doc','Word (.doc)'],['xlsx','Excel (.xlsx)']])el(select,'option',title).value=key
   const row=el(box,'div','','ex-row')
   async function save(share){
    if(!own(uid)||db.reports[r.id]!==r)return
    try{
      const file=ReportFiles.make(r,db.actions,select.value)
      if(share&&navigator.canShare?.({files:[file]}))await navigator.share({files:[file],title:r.name})
      else{
       if(share)toast('Compartir no disponible. Se descargará una copia.')
       const a=el(box,'a');a.download=file.name;a.href=URL.createObjectURL(file);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
      }
      exportError=''
    }catch(e){if(e.name!=='AbortError')toast(exportError='No se pudo exportar. Prueba Descargar.')}
    diagnostic()
   }
   button(row,'Descargar',()=>save(false),'primary')
   button(row,'Compartir',()=>save(true))
 }
 function reports(host){
   const r=db.reports[focused]
   if(r){
    button(host,'‹ Historial',()=>{focused='';render()})
    el(host,'h3',r.name);el(host,'small','Copia histórica · '+when(r.createdAt))
    el(host,'p',ReportFiles.scope(r),'muted')
    if(r.snapshot.legacy)el(host,'p','Informe anterior de Desktop. Se conservaron las cifras y el texto originales. No se guardaron listas de detalle.','muted')
    exportsUI(host,r)
    const metrics=el(host,'details','','ex-group');el(metrics,'summary','Indicadores al generar')
    for(const [k,v] of ReportFiles.metrics(r))el(metrics,'p',k+' · '+v)
    el(host,'p',r.content,'ex-text muted')
    el(host,'p',r.analysis,'ex-text')
    if(r.actions.length)el(host,'h3','Acciones propuestas')
    for(const a of r.actions)suggestion(host,r,a)
    for(const [title,records] of [['Compromisos',r.snapshot.commitments],['Alertas',r.snapshot.alerts]]){
      const box=el(host,'details','','ex-group');el(box,'summary',title+' · '+records.length)
      for(const x of records)el(box,'p',x.description||[x.title,x.responsible,x.dueDate].filter(Boolean).join(' · '))
    }
    return
   }
   el(host,'p','La IA analizará las cifras del período y una selección de tareas y compromisos sincronizados. No consulta Outlook.','muted')
   if(aiError)el(host,'p',aiError)
   if(db.pending&&!generating){
    el(host,'p','Hay una solicitud sin confirmar. Actualiza el historial. Una nueva generación puede tener coste.')
    button(host,'Descartar aviso y permitir otra solicitud',()=>{delete db.pending;aiError='';render()}).disabled=!ready()
   }else button(host,generating?'Generando…':'Generar informe IA',generate,'primary').disabled=!ready()||generating||!view||!view.snapshot.tasks.length&&!view.snapshot.meetings.length
   const rows=Object.values(db.reports).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||a.id.localeCompare(b.id))
   el(host,'h3','Historial · '+rows.length)
   if(!rows.length)el(host,'p','Aquí verás los informes guardados en Mobile y Desktop.','muted')
   for(const r of rows){
    const b=button(host,'',()=>{focused=r.id;render()},'ex-task')
    el(b,'strong',r.name);el(b,'small',when(r.createdAt));el(b,'span',ReportFiles.scope(r))
   }
 }
 // The executive page scrolls with the document. Preserve the first visible alert
 // by key, not by its array position (an alert can move or disappear after editing).
 function captureAlertPosition(host,moved){
   const scroller=document.scrollingElement
   const topbar=document.querySelector('.topbar')?.getBoundingClientRect().bottom||0
   const top=Math.max(topbar,host.querySelector?.('.ex-alert-toolbar')?.getBoundingClientRect().bottom||0)
   const rows=[...host.querySelectorAll('[data-alert-key]')]
   const at=rows.findIndex(row=>row.getBoundingClientRect().bottom>top&&row.getBoundingClientRect().top<window.innerHeight)
   const anchor=rows[at],open=new Set(rows.filter(row=>row.querySelector('details[open]')).map(row=>row.dataset.alertKey))
   let candidates=anchor?[anchor,...rows.slice(at+1),...rows.slice(0,at).reverse()]:[]
   // A decision bumps updatedAt. Following the processed alert would take the
   // reader to the top. Never jump to a distant failed row after a full batch.
   if(moved?.size)candidates=candidates.filter(row=>!moved.has(row.dataset.alertKey)&&
     (moved.size===1||(row.getBoundingClientRect().top<window.innerHeight&&row.getBoundingClientRect().bottom>top)))
   return {scrollTop:scroller.scrollTop,offset:anchor?.getBoundingClientRect().top,
     keys:candidates.map(row=>row.dataset.alertKey),open}
 }
 function restoreAlertPosition(host,saved){
   if(!saved)return
   const rows=new Map([...host.querySelectorAll('[data-alert-key]')].map(row=>[row.dataset.alertKey,row]))
   for(const key of saved.open){const details=rows.get(key)?.querySelector('details');if(details)details.open=true}
   const scroller=document.scrollingElement
   const anchor=saved.keys.map(key=>rows.get(key)).find(Boolean)
   // Restore after the entire new DOM has been attached, before the next paint.
   // A numeric fallback also handles a result set in which every old row disappeared.
   const target=anchor?scroller.scrollTop+anchor.getBoundingClientRect().top-saved.offset:saved.scrollTop
   scroller.scrollTop=Math.max(0,target)
 }
 function render(moved){
   if(!own(uid)||state.mobileView!=='executive')return
   const host=root(),scope=tab==='alerts'?JSON.stringify([uid,filters,alertFilters]):''
   const saved=scope&&scope===renderedAlertScope?captureAlertPosition(host,moved):null
   // Build off-DOM so synchronous replacement never briefly collapses the document.
   const h=document.createDocumentFragment()
   const top=el(h,'div','','ex-row')
   el(top,'h2','Informe ejecutivo')
   button(top,syncing?'…':'Actualizar',()=>void refreshData()).disabled=syncing||generating||alertBusy
   el(h,'small',syncing?'Actualizando…':!ready()?'Datos sin verificar · '+when(db.success):'Actualizado · '+when(checked))
   const nav=el(h,'div','','ex-tabs')
   for(const [k,title] of [['summary','Resumen'],['alerts','Alertas'],['reports','Informe IA']]){
    const b=button(nav,title,()=>{if(alertBusy)return;if(tab!==k){renderedAlertScope='';alertSelection.reset();alertScope='';alertResult=null}tab=k;detail=null;focused='';render()},tab===k?'selected':'')
    b.setAttribute('aria-pressed',String(tab===k));b.disabled=alertBusy
   }
   if(!view && tab!=='reports')el(h,'p','Sin datos de tableros disponibles.')
   else{
    if(view?.repeated.length)el(h,'p','Hay tareas duplicadas entre tableros. Sincroniza para revisar.')
    if(!focused&&view&&!generating)filterUI(h)
    if(tab==='reports')reports(h)
    else if(tab==='summary')summary(h)
    else{
     if(!db.rules?.states||!db.rules?.format)el(h,'p','Estados y fechas pendientes de Desktop actualizado. Los conteos son provisionales.','muted')
     alerts(h)
    }
   }
   host.replaceChildren(h);renderedAlertScope=scope
   restoreAlertPosition(host,saved)
 }
 function install(){
   $('#exec-open').onclick=()=>{setMobileView('executive');if(!alertBusy){tab='summary';renderedAlertScope=alertScope='';alertSelection.reset();alertResult=detail=null;focused=''}render();void refreshData()}
   $('#exec-retry').onclick=()=>void refreshData()
   $('#task-dialog').addEventListener('close',()=>{
     if(!editor)return
     if(editor.position&&editor.scope===alertScope&&tab==='alerts'&&state.mobileView==='executive')restoreAlertPosition(root(),editor.position)
     editor=null;void refreshData()
   })
   const update=()=>{if(state.mobileView==='executive'&&!editor&&!generating&&!deciding&&!alertBusy&&!document.hidden&&!root().contains(document.activeElement))void refreshData(true,false)}
   window.addEventListener('online',()=>{if(uid)void refreshData()})
   window.addEventListener('offline',()=>{checked=0;render();diagnostic()})
   document.addEventListener('visibilitychange',update)
   setInterval(()=>{if(checked&&Date.now()-checked>90000&&!root().querySelector('details[open]'))update()},60000)
 }
 return {install,reset,draft,assertVersion,diagnostic,alertRows,enableAlertActions,createAlertSelection,applyAlertBatch,start:()=>refreshData(false)}
})()
