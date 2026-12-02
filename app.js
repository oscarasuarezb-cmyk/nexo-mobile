const SUPABASE_URL='https://ejixleqymofmjkhitkfq.supabase.co';
const SUPABASE_KEY='sb_publishable_LoWPZM4YPtteZhmkKzvXYg_c4GQDc9H';
const STATUSES=['Sin empezar','En curso','Lista','Archivada'];
const TASK_TYPES=['Operativa','Analítica','Estratégica','Táctica','Desarrollo e innovación','Gestión y coordinación','Administrativa'];
const AUTO_SYNC_MS=5000;
const $=s=>document.querySelector(s);
const state={session:null,userId:null,boards:[],board:null,workspace:null,pages:[],view:'board',pageId:null,role:'viewer',status:'',card:null,newCard:false,deferred:null,saving:false,recorder:null,recordStream:null,recordChunks:[],recordBlob:null,recordStarted:0,recordTimer:null,meetingTasks:[]};

function toast(message){const e=$('#toast');e.textContent=message;e.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.remove('show'),2600)}
function normalize(v){return String(v??'').trim()}
function cardStatus(c){
  const direct=normalize(c.status||c.column||c.state);
  if(STATUSES.includes(direct))return direct;
  const columnId=c.columnId||c.column_id||c.statusId||c.status_id;
  const columns=state.board?.snapshot?.boardColumns||[];
  const column=columns.find(x=>String(x.id)===String(columnId));
  const mapped=normalize(column?.title||column?.name||column?.status);
  return STATUSES.includes(mapped)?mapped:'Sin empezar';
}
function getCards(){return state.board?.snapshot?.boardCards||[]}
function authHeaders(){return {apikey:SUPABASE_KEY,Authorization:`Bearer ${state.session.access_token}`,'Content-Type':'application/json'}}
function decodeUser(token){try{return JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).sub}catch{return null}}
function persist(){localStorage.setItem('nexo_session',JSON.stringify(state.session))}
async function api(path,opts={}){const res=await fetch(SUPABASE_URL+path,{...opts,headers:{...authHeaders(),...(opts.headers||{})}});if(res.status===401&&state.session?.refresh_token){await refresh();return api(path,opts)}if(!res.ok)throw new Error((await res.text())||`Error ${res.status}`);return res.status===204?null:res.json()}
async function refresh(){const r=await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,{method:'POST',headers:{apikey:SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:state.session.refresh_token})});if(!r.ok){logout();throw new Error('La sesión venció')}state.session=await r.json();state.userId=decodeUser(state.session.access_token);persist()}
async function signIn(email,password){const r=await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`,{method:'POST',headers:{apikey:SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({email,password}),signal:AbortSignal.timeout(15000)});if(!r.ok){const x=await r.json().catch(()=>({}));throw new Error(x.error_description||x.msg||'No se pudo ingresar')}state.session=await r.json();state.userId=decodeUser(state.session.access_token);persist()}
function logout(){localStorage.removeItem('nexo_session');state.session=null;state.boards=[];$('#app').classList.add('hidden');$('#login').classList.remove('hidden')}

async function loadWorkspace(){
  try{
    const rows=await api(`/rest/v1/nexo_workspaces?select=snapshot,version,updated_at&user_id=eq.${state.userId}&limit=1`);
    state.workspace=rows?.[0]||null;
    const snap=state.workspace?.snapshot||{};
    const pages=Array.isArray(snap.pages)?snap.pages:[];
    const meetings=Array.isArray(snap.meetings)?snap.meetings:[];
    const boardPageIds=new Set((snap.boardColumns||[]).map(x=>String(x.boardId||x.pageId||'')));
    const docs=pages.filter(p=>!boardPageIds.has(String(p.id))&&!isTrash(p));
    meetings.forEach(m=>{if(!docs.some(p=>String(p.id)===String(m.pageId||m.id)))docs.push({id:m.pageId||m.id,title:m.title||'Reunión',_meeting:m})});
    state.pages=docs.sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||'')));
  }catch{state.workspace=null;state.pages=[]}
}
async function saveWorkspaceSnapshot(){
  if(!state.workspace)throw new Error('No se encontró el espacio sincronizado');
  const next=Number(state.workspace.version||0)+1;
  const result=await api(`/rest/v1/nexo_workspaces?user_id=eq.${state.userId}&version=eq.${state.workspace.version}&select=*`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({snapshot:state.workspace.snapshot,version:next,updated_at:new Date().toISOString()})});
  if(!result?.length)throw new Error('El espacio cambió en otro dispositivo. Sincroniza e inténtalo otra vez.');
  state.workspace.version=next;state.workspace.updated_at=result[0].updated_at;
}
async function loadBoards(){
  await loadWorkspace();
  await api('/rest/v1/rpc/nexo_accept_my_invitations',{method:'POST',body:'{}'}).catch(()=>null);
  const select=encodeURIComponent('id,owner_id,title,snapshot,version,updated_at,nexo_board_members!inner(role,user_id)');
  const rows=await api(`/rest/v1/nexo_shared_boards?select=${select}&nexo_board_members.user_id=eq.${state.userId}&order=updated_at.desc`);
  const mappedBoards=rows.map(b=>{const seen=new Set();const cards=Array.isArray(b.snapshot?.boardCards)?b.snapshot.boardCards:[];b.snapshot.boardCards=cards.filter(card=>{const id=String(card.id||'');if(!id||seen.has(id))return false;seen.add(id);return true});return{...b,myRole:b.nexo_board_members?.[0]?.role||'viewer'}});
  const workspacePages=Array.isArray(state.workspace?.snapshot?.pages)?state.workspace.snapshot.pages:[];
  const activePageIds=new Set(workspacePages.filter(p=>!isTrash(p)).map(p=>String(p.id)));
  state.boards=mappedBoards.filter(b=>{if(String(b.owner_id)!==String(state.userId)||!state.workspace||!activePageIds.size)return true;const rootId=b.snapshot?.rootPageId||b.snapshot?.pageId;return !rootId||activePageIds.has(String(rootId))});
  const remembered=localStorage.getItem('nexo_board_id');
  state.board=state.boards.find(b=>b.id===remembered)||state.boards[0]||null;
  if(state.board){state.role=state.board.myRole;localStorage.setItem('nexo_board_id',state.board.id)}
  render();
}
function render(){renderBoardList();renderBoard()}
function renderBoardList(){
  const host=$('#board-list');host.innerHTML='<div class="drawer-section">TABLEROS</div>';
  const snap=state.workspace?.snapshot||{};
  const pages=Array.isArray(snap.pages)?snap.pages:[];
  const allCards=Array.isArray(snap.boardCards)?snap.boardCards:[];
  const allLinks=Array.isArray(snap.boardLinks)?snap.boardLinks:[];
  const pageById=new Map(pages.map(p=>[String(p.id),p]));
  const cardById=new Map(allCards.map(card=>[String(card.id),card]));
  const boardByRoot=new Map(state.boards.map(board=>[String(board.snapshot?.rootPageId||board.snapshot?.pageId||''),board]));
  const boardById=new Map(state.boards.map(board=>[String(board.id),board]));
  const parentFor=board=>{
    const rootId=String(board.snapshot?.rootPageId||board.snapshot?.pageId||'');
    let parentId=String(pageById.get(rootId)?.parentId||'');
    if(!parentId){const ownPages=Array.isArray(board.snapshot?.pages)?board.snapshot.pages:[];parentId=String(ownPages.find(p=>String(p.id)===rootId)?.parentId||'')}
    if(!parentId){const link=allLinks.find(x=>String(x.childPageId||x.child_page_id)===rootId);const card=link&&cardById.get(String(link.parentCardId||link.parent_card_id));parentId=String(card?.pageId||card?.page_id||'')}
    let parent=boardByRoot.get(parentId);
    if(!parent){for(const candidate of state.boards){if(candidate.id===board.id)continue;const links=Array.isArray(candidate.snapshot?.boardLinks)?candidate.snapshot.boardLinks:[];if(links.some(x=>String(x.childPageId||x.child_page_id)===rootId)){parent=candidate;break}const cards=Array.isArray(candidate.snapshot?.boardCards)?candidate.snapshot.boardCards:[];if(cards.some(card=>String(card.childPageId||card.child_page_id||'')===rootId||String(card.linkedBoardId||card.linked_board_id||'')===String(board.id))){parent=candidate;break}}}
    const explicit=board.snapshot?.parentBoardId||board.snapshot?.parent_board_id;if(!parent&&explicit)parent=boardById.get(String(explicit));
    return parent;
  };
  const children=new Map(),roots=[];
  state.boards.forEach(board=>{const parent=parentFor(board);if(parent){const key=String(parent.id);if(!children.has(key))children.set(key,[]);children.get(key).push(board)}else roots.push(board)});
  const addBoard=(board,depth=0)=>{const btn=document.createElement('button');btn.className='board-item'+(depth?' child':'')+(state.view==='board'&&board.id===state.board?.id?' active':'');btn.style.setProperty('--depth',String(depth));btn.innerHTML=`▦ ${escapeHtml(board.title||'Tablero')}<small>${roleName(board.myRole)}</small>`;btn.onclick=()=>{state.view='board';state.board=board;state.role=board.myRole;state.status='';localStorage.setItem('nexo_board_id',board.id);closeDrawer();render()};host.append(btn);(children.get(String(board.id))||[]).forEach(child=>addBoard(child,depth+1))};
  roots.forEach(board=>addBoard(board));
  if(state.pages.length){const label=document.createElement('div');label.className='drawer-section';label.textContent='REUNIONES Y APUNTES';host.append(label)}
  state.pages.forEach(p=>{const btn=document.createElement('button');btn.className='board-item'+(state.view==='page'&&String(p.id)===String(state.pageId)?' active':'');btn.innerHTML=`▤ ${escapeHtml(p.title||p.name||'Página')}`;btn.onclick=()=>{state.view='page';state.pageId=p.id;closeDrawer();render()};host.append(btn)});
}
function roleName(role){return({owner:'Propietario',admin:'Administrador',editor:'Editor',viewer:'Sólo lectura'})[role]||role}
function renderBoard(){
  if(state.view==='page'){renderPage();return}
  $('#board-title').textContent=state.board?.title||'Sin tableros compartidos';$('#role-label').textContent=state.board?roleName(state.role).toUpperCase():'';
  $('.filters').classList.remove('hidden');$('#status-tabs').classList.remove('hidden');$('#columns').classList.remove('hidden');$('#page-view').classList.add('hidden');
  const cards=getCards();const areas=[...new Set(cards.map(c=>normalize(c.area)).filter(Boolean))].sort();const people=[...new Set(cards.map(c=>normalize(c.responsible||c.person)).filter(Boolean))].sort();
  fillSelect('#area-filter',areas,'Todas las áreas');fillSelect('#person-filter',people,'Todas las personas');fillData('#areas',areas);fillData('#people',people);
  const tabs=$('#status-tabs');tabs.innerHTML='';['',...STATUSES].forEach(s=>{const b=document.createElement('button');b.textContent=s||'Todas';b.className=state.status===s?'active':'';b.onclick=()=>{state.status=s;renderBoard()};tabs.append(b)});
  const area=$('#area-filter').value,person=$('#person-filter').value;const filtered=cards.filter(c=>(!state.status||cardStatus(c)===state.status)&&(!area||normalize(c.area)===area)&&(!person||normalize(c.responsible||c.person)===person));
  const columns=$('#columns');columns.innerHTML='';const statuses=innerWidth<760&&state.status?[state.status]:STATUSES;
  statuses.forEach(status=>{const list=filtered.filter(c=>cardStatus(c)===status);const columnData=(state.board?.snapshot?.boardColumns||[]).find(c=>normalize(c.name||c.title)===status);const col=document.createElement('section');col.className='column';col.dataset.status=status;col.innerHTML=`<div class="column-head"><i class="dot"></i><strong>${status}</strong><span class="count">${list.length}</span></div><div class="cards"></div>${state.role!=='viewer'&&columnData?'<button class="add-mobile-task" type="button">＋ Nueva tarea</button>':''}`;const h=col.querySelector('.cards');list.sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''))).forEach(c=>h.append(taskCard(c)));const add=col.querySelector('.add-mobile-task');if(add)add.onclick=()=>openNewTask(columnData);columns.append(col)});
  $('#empty').classList.toggle('hidden',!!filtered.length||!state.board);columns.classList.toggle('hidden',!state.board);
}
function renderPage(){
  const page=state.pages.find(p=>String(p.id)===String(state.pageId));if(!page){state.view='board';renderBoard();return}
  const snap=state.workspace?.snapshot||{};const blocks=(snap.blocks||[]).filter(b=>String(b.pageId||b.page_id)===String(page.id));
  const meeting=page._meeting||(snap.meetings||[]).find(m=>String(m.pageId||m.id)===String(page.id));
  $('#board-title').textContent=page.title||page.name||'Página';$('#role-label').textContent=meeting?'REUNIÓN':'APUNTE';
  $('.filters').classList.add('hidden');$('#status-tabs').classList.add('hidden');$('#columns').classList.add('hidden');$('#empty').classList.add('hidden');
  const host=$('#page-view');host.classList.remove('hidden');let html='';
  let meetingTasks=[];
  if(meeting){
    const date=meeting.createdAt||meeting.startedAt||page.createdAt;html+=date?`<p class="meeting-meta">${escapeHtml(formatDateTime(date))}</p>`:'';
    const transcript=normalize(meeting.transcript||meeting.transcription||meeting.text);if(transcript)html+=`<h3>Transcripción</h3><p class="transcript">${escapeHtml(transcript)}</p>`;
    let raw=meeting.tasks||meeting.detectedTasks||meeting.suggestedTasks||[];
    if(!raw.length&&meeting.tasksJson){try{raw=JSON.parse(meeting.tasksJson)||[]}catch{raw=[]}}
    meetingTasks=raw.map((t,i)=>normalizeMeetingTask(t,i));
    if(!meetingTasks.length)meetingTasks=blocks.filter(b=>/todo|task/i.test(normalize(b.type))).map((b,i)=>normalizeMeetingTask({title:blockText(b)},i));
    if(meetingTasks.length)html+=meetingTaskEditor(meetingTasks);
  }
  blocks.sort((a,b)=>(a.position??0)-(b.position??0)).forEach(b=>{const text=blockText(b);if(!text)return;const type=normalize(b.type);if(meeting&&/todo|task/i.test(type))return;if(/heading|title/i.test(type))html+=`<h3>${escapeHtml(text)}</h3>`;else html+=`<p>${escapeHtml(text)}</p>`});
  host.innerHTML=html||'<p class="muted">Esta página todavía no tiene contenido sincronizado.</p>';
  if(meetingTasks.length){host.querySelector('#send-meeting-tasks').onclick=()=>sendMeetingTasks(host);}
}
function normalizeMeetingTask(t,i){
  if(typeof t==='string')return{title:t,included:true};
  return{title:t.title||t.text||t.task||`TAREA ${i+1}`,responsible:t.responsible||t.person||t.assignee||'',area:t.area||'',dueDate:isoDate(t.dueDate||t.due||t.suggestedDate),estimatedHours:t.estimatedHours??t.hours??'',included:t.selected!==false&&t.included!==false};
}
function meetingTaskEditor(tasks){
  const boardOptions=state.boards.map(b=>`<option value="${escapeHtml(b.id)}"${b.id===state.board?.id?' selected':''}>${escapeHtml(b.title)}</option>`).join('');
  return `<section class="meeting-tasks"><h3>Tareas sugeridas</h3><p class="meeting-help">Valida y edita cada sugerencia antes de enviarla.</p>${tasks.map((t,i)=>`<div class="meeting-task" data-index="${i}"><label class="include-task"><input type="checkbox" data-field="included"${t.included?' checked':''}> Incluir tarea ${i+1}</label><label>Tarea<input data-field="title" value="${escapeHtml(t.title).toUpperCase()}"></label><div class="task-fields"><label>Responsable<input data-field="responsible" value="${escapeHtml(t.responsible)}" list="people"></label><label>Área<input data-field="area" value="${escapeHtml(t.area)}" list="areas"></label><label>Fecha sugerida<input data-field="dueDate" type="date" value="${escapeHtml(t.dueDate)}"></label><label>Horas estimadas<input data-field="estimatedHours" type="number" min="0" step="0.5" value="${escapeHtml(t.estimatedHours)}"></label></div></div>`).join('')}<div class="meeting-send"><label>Tablero destino<select id="meeting-board-target">${boardOptions}</select></label><button id="send-meeting-tasks" class="primary" type="button">Enviar tareas validadas al tablero</button></div></section>`;
}
async function sendMeetingTasks(host){
  const boardId=host.querySelector('#meeting-board-target').value;const board=state.boards.find(b=>b.id===boardId);if(!board)return toast('Selecciona un tablero');if(board.myRole==='viewer')return toast('No tienes permiso para editar este tablero');
  const columns=board.snapshot?.boardColumns||[];const first=columns.find(c=>normalize(c.title||c.name)==='Sin empezar')||columns[0];if(!first)return toast('El tablero no tiene columnas');
  const cards=board.snapshot.boardCards||(board.snapshot.boardCards=[]);let position=Math.max(0,...cards.filter(c=>String(c.columnId||c.column_id)===String(first.id)).map(c=>Number(c.position)||0))+1;let added=0;
  host.querySelectorAll('.meeting-task').forEach(row=>{if(!row.querySelector('[data-field="included"]').checked)return;const value=f=>normalize(row.querySelector(`[data-field="${f}"]`).value);const title=value('title');if(!title)return;cards.push({id:crypto.randomUUID(),pageId:board.snapshot.rootPageId||first.pageId||null,columnId:first.id,title:title.toUpperCase(),responsible:value('responsible'),area:value('area'),taskType:'',startDate:'',dueDate:value('dueDate')||'',location:'',details:'',comments:'',estimatedHours:Number(value('estimatedHours'))||0,position:position++,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});added++});
  if(!added)return toast('Selecciona al menos una tarea');
  const next=board.version+1;const result=await api(`/rest/v1/nexo_shared_boards?id=eq.${board.id}&version=eq.${board.version}&select=*`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({snapshot:board.snapshot,version:next,updated_at:new Date().toISOString(),updated_by:state.userId})});
  if(!result.length)throw new Error('El tablero cambió en otro dispositivo. Sincroniza e inténtalo otra vez.');board.version=next;board.updated_at=result[0].updated_at;toast(`${added} tarea${added===1?'':'s'} enviada${added===1?'':'s'} al tablero`);
}
function blockText(b){const v=b.text??b.content??b.value??b.title;if(typeof v==='string')return v;if(Array.isArray(v))return v.map(x=>typeof x==='string'?x:(x.plain_text||x.text||'')).join('');if(v&&typeof v==='object')return v.text||v.value||v.plain_text||'';return''}
function isTrash(p){return !!(p.archived||p.trashed||p.deletedAt||p.inTrash)}
function formatDateTime(v){try{return new Intl.DateTimeFormat('es-BO',{dateStyle:'medium',timeStyle:'short'}).format(new Date(v))}catch{return String(v||'')}}
function taskCard(card){const b=document.createElement('article');b.className='task-card';const person=normalize(card.responsible||card.person),area=normalize(card.area),taskType=normalize(card.taskType||card.task_type),hours=card.estimatedHours??card.hours;const due=normalize(card.dueDate||card.due);b.innerHTML=`<button class="task-card-open" type="button" aria-label="Abrir tarea ${escapeHtml(card.title||'SIN TÍTULO')}"><h4>${escapeHtml(card.title||'SIN TÍTULO')}</h4><div class="meta">${area?`<span class="chip">${escapeHtml(area)}</span>`:''}${taskType?`<span class="chip type">${escapeHtml(taskType)}</span>`:''}${person?`<span class="chip person">${escapeHtml(person)}</span>`:''}${hours?`<span class="chip person">${escapeHtml(hours)} h</span>`:''}</div>${due?`<p class="due">Fecha límite · ${formatDate(due)}</p>`:''}</button>${state.role!=='viewer'?'<button class="task-delete-visible" type="button">Eliminar</button>':''}`;b.querySelector('.task-card-open').onclick=()=>openTask(card);const remove=b.querySelector('.task-delete-visible');if(remove)remove.onclick=async e=>{e.stopPropagation();try{await deleteTask(card)}catch(err){toast(err.message)}};return b}
function fillSelect(sel,values,label){const e=$(sel),v=e.value;e.innerHTML=`<option value="">${label}</option>`+values.map(x=>`<option>${escapeHtml(x)}</option>`).join('');e.value=values.includes(v)?v:''}
function fillData(sel,values){$(sel).innerHTML=values.map(x=>`<option value="${escapeHtml(x)}">`).join('')}
function openTask(card){state.newCard=false;populateTaskDialog(card)}
function openNewTask(column){const now=new Date().toISOString();const card={id:crypto.randomUUID(),pageId:state.board.snapshot.rootPageId,columnId:column.id,title:'',position:0,responsible:'',area:'',taskType:'',startDate:'',dueDate:'',location:'',details:'',comments:'',estimatedHours:0,createdAt:now,updatedAt:now};state.newCard=true;populateTaskDialog(card)}
function populateTaskDialog(card){state.card=card;$('#task-dialog-title').textContent=state.newCard?'Nueva tarea':(card.title||'Tarea');$('#task-title').value=card.title||'';$('#task-area').value=card.area||'';$('#task-type').innerHTML='<option value="">Sin definir</option>'+TASK_TYPES.map(type=>`<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join('');$('#task-type').value=card.taskType||card.task_type||'';$('#task-person').value=card.responsible||card.person||'';$('#task-hours').value=card.estimatedHours??card.hours??'';$('#task-start').value=isoDate(card.startDate||card.start);$('#task-due').value=isoDate(card.dueDate||card.due);$('#task-location').value=card.location||'';$('#task-details').value=card.details||card.description||'';$('#task-comments').value=card.comments||'';const columns=state.board?.snapshot?.boardColumns||[];$('#task-status').innerHTML=columns.map(c=>`<option value="${escapeHtml(c.id)}"${String(card.columnId)===String(c.id)?' selected':''}>${escapeHtml(c.name||c.title)}</option>`).join('');$('#save-task').classList.toggle('hidden',state.role==='viewer');$('#delete-task').classList.toggle('hidden',state.role==='viewer'||state.newCard);['#task-title','#task-area','#task-type','#task-person','#task-hours','#task-start','#task-due','#task-location','#task-details','#task-comments','#task-status'].forEach(s=>$(s).disabled=state.role==='viewer');$('#task-dialog').showModal()}
async function saveTask(){
  if(state.role==='viewer'||state.saving)return;
  state.saving=true;$('#save-task').disabled=true;
  const c=state.card;const wasNew=state.newCard;const cards=state.board.snapshot.boardCards||(state.board.snapshot.boardCards=[]);let inserted=false;
  try{
    c.title=normalize($('#task-title').value).toUpperCase();if(!c.title)throw new Error('Escribe el nombre de la tarea');
    c.columnId=$('#task-status').value;c.area=normalize($('#task-area').value);c.taskType=normalize($('#task-type').value);c.responsible=normalize($('#task-person').value);c.estimatedHours=Number($('#task-hours').value)||0;c.startDate=$('#task-start').value||'';c.dueDate=$('#task-due').value||'';c.location=normalize($('#task-location').value);c.details=normalize($('#task-details').value);c.comments=normalize($('#task-comments').value);c.updatedAt=new Date().toISOString();
    if(wasNew&&!cards.some(x=>String(x.id)===String(c.id))){c.position=cards.filter(x=>String(x.columnId)===String(c.columnId)).length;cards.unshift(c);inserted=true}
    const next=state.board.version+1;
    const result=await api(`/rest/v1/nexo_shared_boards?id=eq.${state.board.id}&version=eq.${state.board.version}&select=*`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({snapshot:state.board.snapshot,version:next,updated_at:new Date().toISOString(),updated_by:state.userId})});
    if(!result.length)throw new Error('El tablero cambió en otro dispositivo. Sincroniza e inténtalo otra vez.');
    state.board.version=next;state.board.updated_at=result[0].updated_at;$('#task-dialog').close();state.newCard=false;render();toast('Tarea guardada y sincronizada');
  }catch(e){if(wasNew&&inserted){const i=cards.indexOf(c);if(i>=0)cards.splice(i,1)}throw e}
  finally{state.saving=false;$('#save-task').disabled=false}
}
async function removeCardFromBoard(cardId){const board=state.board;const cards=board?.snapshot?.boardCards||[];const index=cards.findIndex(c=>String(c.id)===String(cardId));if(index<0)return'already-removed';const removed=cards.splice(index,1)[0];const next=board.version+1;try{const result=await api(`/rest/v1/nexo_shared_boards?id=eq.${board.id}&version=eq.${board.version}&select=*`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({snapshot:board.snapshot,version:next,updated_at:new Date().toISOString(),updated_by:state.userId})});if(!result.length){cards.splice(index,0,removed);return'conflict'}board.version=next;board.updated_at=result[0].updated_at;return'deleted'}catch(error){cards.splice(index,0,removed);throw error}}
async function deleteTask(card,closeDialog=false){if(state.role==='viewer'||!card||state.saving)return;if(!confirm(`¿Eliminar definitivamente la tarea “${card.title}”?\n\nSe eliminará también en los demás dispositivos.`))return;state.saving=true;try{let result=await removeCardFromBoard(card.id);if(result==='conflict'){await loadBoards();result=await removeCardFromBoard(card.id)}if(result==='conflict')throw new Error('No se pudo eliminar porque el tablero sigue cambiando. Inténtalo nuevamente.');if(closeDialog&&$('#task-dialog').open)$('#task-dialog').close();render();toast(result==='already-removed'?'La tarea ya estaba eliminada':'Tarea eliminada y sincronizada')}catch(error){await loadBoards().catch(()=>{});throw error}finally{state.saving=false}}
async function deleteCurrentTask(){if(state.newCard)return;return deleteTask(state.card,true)}
function escapeHtml(s){return String(s).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
function isoDate(v){const m=String(v||'').match(/\d{4}-\d{2}-\d{2}/);return m?m[0]:''}
function formatDate(v){const d=isoDate(v);if(!d)return v;const [y,m,day]=d.split('-');return `${day}/${m}/${y}`}
function openDrawer(){$('#drawer').classList.add('open');$('#scrim').classList.add('open')}
function closeDrawer(){$('#drawer').classList.remove('open');$('#scrim').classList.remove('open')}

function openAudioDb(){return new Promise((resolve,reject)=>{const req=indexedDB.open('nexo-local-audio',1);req.onupgradeneeded=()=>req.result.createObjectStore('recordings');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
async function storeLocalAudio(id,blob){const db=await openAudioDb();return new Promise((resolve,reject)=>{const tx=db.transaction('recordings','readwrite');tx.objectStore('recordings').put(blob,id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)})}
function formatClock(seconds){return `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`}
function resetMeetingDialog(){
  clearInterval(state.recordTimer);state.recordTimer=null;state.recordChunks=[];state.recordBlob=null;state.meetingTasks=[];state.recordStarted=0;
  $('#record-time').textContent='00:00';$('#record-dot').classList.remove('active');$('#start-recording').classList.remove('hidden');$('#stop-recording').classList.add('hidden');$('#meeting-audio').classList.add('hidden');$('#meeting-audio').removeAttribute('src');$('#meeting-result').classList.add('hidden');$('#meeting-progress').textContent='';$('#meeting-transcript').value='';$('#live-meeting-tasks').innerHTML='';
}
function openMeetingDialog(){resetMeetingDialog();$('#meeting-dialog').showModal()}
async function beginRecording(){
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error('Este dispositivo no permite grabar desde el navegador');
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});state.recordStream=stream;
  const preferred=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));state.recorder=new MediaRecorder(stream,preferred?{mimeType:preferred}:undefined);state.recordChunks=[];
  state.recorder.ondataavailable=e=>{if(e.data?.size)state.recordChunks.push(e.data)};
  state.recorder.onstop=async()=>{state.recordBlob=new Blob(state.recordChunks,{type:state.recorder.mimeType||'audio/webm'});stream.getTracks().forEach(t=>t.stop());state.recordStream=null;const audio=$('#meeting-audio');audio.src=URL.createObjectURL(state.recordBlob);audio.classList.remove('hidden');$('#meeting-result').classList.remove('hidden');$('#meeting-progress').textContent='Grabación guardada localmente. Ya puedes escucharla o transcribirla.'};
  state.recorder.start(1000);state.recordStarted=Date.now();$('#record-dot').classList.add('active');$('#start-recording').classList.add('hidden');$('#stop-recording').classList.remove('hidden');state.recordTimer=setInterval(()=>$('#record-time').textContent=formatClock(Math.floor((Date.now()-state.recordStarted)/1000)),1000);
}
function finishRecording(){if(state.recorder?.state==='recording')state.recorder.stop();clearInterval(state.recordTimer);state.recordTimer=null;$('#record-dot').classList.remove('active');$('#stop-recording').classList.add('hidden')}
async function callNexoAi(action,body,isForm=false){
  const headers={apikey:SUPABASE_KEY,Authorization:`Bearer ${state.session.access_token}`};if(!isForm)headers['Content-Type']='application/json';
  const res=await fetch(`${SUPABASE_URL}/functions/v1/nexo-ai?action=${action}`,{method:'POST',headers,body:isForm?body:JSON.stringify(body)});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.error||'No se pudo procesar la reunión');return data;
}
async function transcribeMeeting(){
  if(!state.recordBlob)throw new Error('Primero graba una reunión');const fd=new FormData();const ext=state.recordBlob.type.includes('mp4')?'m4a':'webm';fd.append('audio',state.recordBlob,`reunion.${ext}`);$('#meeting-progress').textContent='Transcribiendo el audio con OpenAI…';$('#transcribe-recording').disabled=true;
  try{const data=await callNexoAi('transcribe',fd,true);$('#meeting-transcript').value=data.text||'';$('#meeting-progress').textContent='Transcripción completada. Puedes corregirla antes de generar tareas.'}finally{$('#transcribe-recording').disabled=false}
}
function renderGeneratedTasks(){
  const host=$('#live-meeting-tasks');if(!state.meetingTasks.length){host.innerHTML='<p class="muted">No se detectaron compromisos claros.</p>';return}
  host.innerHTML='<h3>Tareas sugeridas</h3><p class="meeting-help">Valida y edita cada sugerencia antes de guardar.</p>'+state.meetingTasks.map((t,i)=>`<div class="meeting-task-preview" data-i="${i}"><label class="include-task"><input data-f="selected" type="checkbox"${t.selected!==false?' checked':''}> Incluir tarea ${i+1}</label><label>Tarea<input data-f="title" value="${escapeHtml(t.title).toUpperCase()}"></label><div class="task-fields"><label>Responsable<input data-f="responsible" value="${escapeHtml(t.responsible||'')}" list="people"></label><label>Área<input data-f="area" value="${escapeHtml(t.area||'')}" list="areas"></label><label>Fecha sugerida<input data-f="dueDate" type="date" value="${escapeHtml(t.dueDate||'')}"></label><label>Horas estimadas<input data-f="estimatedHours" type="number" min="0" step="0.5" value="${escapeHtml(t.estimatedHours||'')}"></label></div></div>`).join('')
}
function collectGeneratedTasks(){return [...document.querySelectorAll('.meeting-task-preview')].map(row=>{const value=f=>normalize(row.querySelector(`[data-f="${f}"]`).value);return{title:value('title').toUpperCase(),responsible:value('responsible'),area:value('area'),dueDate:value('dueDate'),estimatedHours:Number(value('estimatedHours'))||0,selected:row.querySelector('[data-f="selected"]').checked}}).filter(t=>t.title)}
async function generateMeetingTasks(){
  const transcript=normalize($('#meeting-transcript').value);if(!transcript)throw new Error('Primero transcribe el audio o escribe la transcripción');$('#meeting-progress').textContent='Analizando compromisos y responsables…';$('#generate-meeting-tasks').disabled=true;
  try{const data=await callNexoAi('tasks',{transcript,meetingDate:new Date().toISOString().slice(0,10)});state.meetingTasks=data.tasks||[];renderGeneratedTasks();$('#meeting-progress').textContent='Tareas sugeridas listas para validar.'}finally{$('#generate-meeting-tasks').disabled=false}
}
async function saveMeeting(){
  if(!state.workspace)throw new Error('Sincroniza el espacio antes de guardar');const id=crypto.randomUUID(),now=new Date().toISOString(),transcript=$('#meeting-transcript').value.trim(),tasks=collectGeneratedTasks();const title=`Reunión ${new Intl.DateTimeFormat('es-BO',{dateStyle:'short',timeStyle:'medium'}).format(new Date())}`;
  if(state.recordBlob)await storeLocalAudio(id,state.recordBlob);const snap=state.workspace.snapshot||(state.workspace.snapshot={});(snap.meetings||(snap.meetings=[])).push({id,pageId:id,title,createdAt:now,startedAt:now,transcript,tasks,tasksJson:JSON.stringify(tasks),audioLocalOnly:true,filePath:''});(snap.pages||(snap.pages=[])).push({id,title,createdAt:now,updatedAt:now,type:'meeting'});await saveWorkspaceSnapshot();$('#meeting-dialog').close();resetMeetingDialog();await loadBoards();toast('Reunión guardada y sincronizada')
}

let automaticSyncTimer;
async function synchronizeAutomatically(){
  const editing=$('#task-dialog')?.open||state.saving||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName);
  if(!state.session||document.hidden||editing)return;
  try{await loadBoards()}catch{}
}
function startAutomaticSync(){
  if(automaticSyncTimer)clearInterval(automaticSyncTimer);
  automaticSyncTimer=setInterval(synchronizeAutomatically,AUTO_SYNC_MS);
}
window.addEventListener('focus',synchronizeAutomatically);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void synchronizeAutomatically()});

$('#login-form').onsubmit=async e=>{e.preventDefault();$('#login-error').textContent='';try{await signIn($('#email').value,$('#password').value);await start()}catch(err){$('#login-error').textContent=err.message}};
$('#logout').onclick=logout;$('#menu-btn').onclick=openDrawer;$('#close-drawer').onclick=closeDrawer;$('#scrim').onclick=closeDrawer;$('#sync-btn').onclick=async()=>{try{await loadBoards();toast('Sincronizado')}catch(e){toast(e.message)}};
if($('#record-btn'))$('#record-btn').onclick=openMeetingDialog;if($('#start-recording'))$('#start-recording').onclick=async()=>{try{await beginRecording()}catch(e){toast(e.message)}};if($('#stop-recording'))$('#stop-recording').onclick=finishRecording;if($('#transcribe-recording'))$('#transcribe-recording').onclick=async()=>{try{await transcribeMeeting()}catch(e){$('#meeting-progress').textContent=e.message}};if($('#generate-meeting-tasks'))$('#generate-meeting-tasks').onclick=async()=>{try{await generateMeetingTasks()}catch(e){$('#meeting-progress').textContent=e.message}};if($('#save-meeting'))$('#save-meeting').onclick=async()=>{try{await saveMeeting()}catch(e){$('#meeting-progress').textContent=e.message}};if($('#close-meeting'))$('#close-meeting').onclick=()=>{if(state.recorder?.state==='recording')finishRecording()};
$('#area-filter').onchange=renderBoard;$('#person-filter').onchange=renderBoard;
$('#task-form').onsubmit=async e=>{if(e.submitter?.value==='cancel')return;e.preventDefault();try{await saveTask()}catch(err){toast(err.message)}};
$('#delete-task').onclick=async()=>{try{await deleteCurrentTask()}catch(err){toast(err.message)}};
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();state.deferred=e;$('#install-btn').classList.remove('hidden')});$('#install-btn').onclick=async()=>{if(state.deferred){state.deferred.prompt();await state.deferred.userChoice;state.deferred=null;$('#install-btn').classList.add('hidden')}};
async function start(){if(!state.session)return;$('#login').classList.add('hidden');$('#app').classList.remove('hidden');try{await loadBoards();startAutomaticSync()}catch(e){if(/sesión/i.test(e.message))return;toast('No se pudieron cargar los tableros')}}
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js'));
try{state.session=JSON.parse(localStorage.getItem('nexo_session'));state.userId=state.session&&decodeUser(state.session.access_token)}catch{}start();

