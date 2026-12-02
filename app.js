const SUPABASE_URL='https://ejixleqymofmjkhitkfq.supabase.co';
const SUPABASE_KEY='sb_publishable_LoWPZM4YPtteZhmkKzvXYg_c4GQDc9H';
const STATUSES=['Sin empezar','En curso','Lista','Archivada'];
const TASK_TYPES=['Operativa','Analítica','Estratégica','Táctica','Desarrollo e innovación','Gestión y coordinación','Administrativa'];
const $=s=>document.querySelector(s);
const state={session:null,userId:null,boards:[],board:null,workspace:null,pages:[],view:'board',pageId:null,role:'viewer',status:'',card:null,newCard:false,deferred:null,recorder:null,recordStream:null,recordChunks:[],recordBlob:null,recordStarted:0,recordTimer:null,meetingTasks:[],workloadView:'area',workloadStatuses:[],voiceRecorder:null,voiceStream:null,voiceChunks:[],voiceBlob:null};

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
function boardPageId(snapshot){return String(snapshot?.rootPageId||'')}
function pageColumns(snapshot,pageId=boardPageId(snapshot)){return (snapshot?.boardColumns||[]).filter(c=>String(c.pageId||c.page_id||'')===String(pageId))}
function pageCards(snapshot,pageId=boardPageId(snapshot)){return (snapshot?.boardCards||[]).filter(c=>String(c.pageId||c.page_id||'')===String(pageId))}
function getCards(){return pageCards(state.board?.snapshot)}
function authHeaders(){return {apikey:SUPABASE_KEY,Authorization:`Bearer ${state.session.access_token}`,'Content-Type':'application/json'}}
function decodeUser(token){try{return JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).sub}catch{return null}}
function persist(){localStorage.setItem('nexo_session',JSON.stringify(state.session))}
async function api(path,opts={}){const res=await fetch(SUPABASE_URL+path,{...opts,headers:{...authHeaders(),...(opts.headers||{})}});if(res.status===401&&state.session?.refresh_token){await refresh();return api(path,opts)}if(!res.ok)throw new Error((await res.text())||`Error ${res.status}`);const raw=await res.text();if(!raw.trim())return null;try{return JSON.parse(raw)}catch{throw new Error('Respuesta inválida del servidor (HTTP '+res.status+').')}}
async function refresh(){const r=await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,{method:'POST',headers:{apikey:SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:state.session.refresh_token})});if(!r.ok){logout();throw new Error('La sesión venció')}state.session=await r.json();state.userId=decodeUser(state.session.access_token);persist()}
async function signIn(email,password){const r=await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`,{method:'POST',headers:{apikey:SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({email,password})});if(!r.ok){const x=await r.json().catch(()=>({}));throw new Error(x.error_description||x.msg||'No se pudo ingresar')}state.session=await r.json();state.userId=decodeUser(state.session.access_token);persist()}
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
function mergeBoardIntoWorkspace(snapshot,boardSnapshot){
  if(!snapshot||!boardSnapshot||boardSnapshot.format!=='nexo-board')return false;
  const pageIds=new Set((boardSnapshot.pages||[]).map(item=>String(item.id)));
  if(!pageIds.size)return false;
  const cardIds=new Set((boardSnapshot.boardCards||[]).map(item=>String(item.id)));
  const before=JSON.stringify(snapshot);
  const merge=(key,belongs)=>{const current=Array.isArray(snapshot[key])?snapshot[key]:[];const incoming=Array.isArray(boardSnapshot[key])?boardSnapshot[key]:[];snapshot[key]=[...current.filter(item=>!belongs(item)),...structuredClone(incoming)]};
  merge('pages',item=>pageIds.has(String(item.id)));
  for(const key of ['blocks','boardColumns','boardCards','meetings'])merge(key,item=>pageIds.has(String(item.pageId||item.page_id)));
  merge('boardLinks',item=>pageIds.has(String(item.childPageId||item.child_page_id))||cardIds.has(String(item.parentCardId||item.parent_card_id)));
  return before!==JSON.stringify(snapshot);
}
async function mirrorBoardsToWorkspace(){
  if(!state.workspace||!state.boards.length)return;
  const apply=()=>{let changed=false;for(const board of state.boards)changed=mergeBoardIntoWorkspace(state.workspace.snapshot||(state.workspace.snapshot={}),board.snapshot)||changed;return changed};
  for(let attempt=0;attempt<5;attempt++){
    if(attempt>0)await loadWorkspace();
    if(!apply())return;
    try{await saveWorkspaceSnapshot();return}catch(error){
      if(!/cambi[oó] en otro dispositivo/i.test(String(error?.message||error))||attempt===4)throw error;
    }
  }
}
async function loadBoards(){
  await loadWorkspace();
  await api('/rest/v1/rpc/nexo_accept_my_invitations',{method:'POST',body:'{}'}).catch(()=>null);
  const select=encodeURIComponent('id,owner_id,title,snapshot,version,updated_at,nexo_board_members!inner(role,user_id)');
  const rows=await api(`/rest/v1/nexo_shared_boards?select=${select}&nexo_board_members.user_id=eq.${state.userId}&order=updated_at.desc`);
  const workspacePages=(state.workspace?.snapshot?.pages||[]).filter(page=>!isTrash(page)).map((page,index)=>({...page,_workspaceIndex:index}));
  const activeBoardIds=new Set(workspacePages.filter(page=>page.kind==='board').map(page=>String(page.id)));
  const available=rows.map(b=>({...b,myRole:b.nexo_board_members?.[0]?.role||'viewer'})).filter(board=>String(board.owner_id)!==String(state.userId)||!state.workspace||activeBoardIds.has(String(board.id)));
  const byId=new Map(available.map(board=>[String(board.id),board]));
  const pageIds=new Set(workspacePages.map(page=>String(page.id)));
  const children=new Map();
  workspacePages.forEach(page=>{const parent=page.parentId&&pageIds.has(String(page.parentId))?String(page.parentId):'';children.set(parent,[...(children.get(parent)||[]),page])});
  for(const siblings of children.values())siblings.sort((a,b)=>(Number(a.position)||0)-(Number(b.position)||0)||a._workspaceIndex-b._workspaceIndex);
  const ordered=[];const used=new Set();
  const visit=(parent='',depth=0)=>{for(const page of children.get(parent)||[]){const board=byId.get(String(page.id));if(board){board._depth=depth;ordered.push(board);used.add(String(board.id))}visit(String(page.id),depth+1)}};
  visit();available.forEach(board=>{if(!used.has(String(board.id))){board._depth=0;ordered.push(board)}});state.boards=ordered;
  await mirrorBoardsToWorkspace();
  const remembered=localStorage.getItem('nexo_board_id');
  state.board=state.boards.find(b=>b.id===remembered)||state.boards[0]||null;
  if(state.board){state.role=state.board.myRole;localStorage.setItem('nexo_board_id',state.board.id)}
  render();
}
function render(){renderBoardList();renderBoard()}
function renderBoardList(){
  const host=$('#board-list');host.innerHTML='<div class="drawer-section">TABLEROS</div>';
  state.boards.forEach(b=>{const btn=document.createElement('button');btn.className='board-item'+(state.view==='board'&&b.id===state.board?.id?' active':'');btn.style.paddingLeft=`${18+Math.min(Number(b._depth)||0,4)*22}px`;btn.innerHTML=`▦ ${escapeHtml(b.title||'Tablero')}<small>${roleName(b.myRole)}</small>`;btn.onclick=()=>{state.view='board';state.board=b;state.role=b.myRole;state.status='';localStorage.setItem('nexo_board_id',b.id);closeDrawer();render()};host.append(btn)});
  if(state.pages.length){const label=document.createElement('div');label.className='drawer-section';label.textContent='REUNIONES Y APUNTES';host.append(label)}
  state.pages.forEach(p=>{const btn=document.createElement('button');btn.className='board-item'+(state.view==='page'&&String(p.id)===String(state.pageId)?' active':'');btn.innerHTML=`▤ ${escapeHtml(p.title||p.name||'Página')}`;btn.onclick=()=>{state.view='page';state.pageId=p.id;closeDrawer();render()};host.append(btn)});
}
function roleName(role){return({owner:'Propietario',admin:'Administrador',editor:'Editor',viewer:'Sólo lectura'})[role]||role}
function renderBoard(){
  if(state.view==='page'){renderPage();return}
  $('#workload-btn').classList.remove('hidden');
  $('#board-title').textContent=state.board?.title||'Sin tableros compartidos';$('#role-label').textContent=state.board?roleName(state.role).toUpperCase():'';
  $('.filters').classList.remove('hidden');$('#status-tabs').classList.remove('hidden');$('#columns').classList.remove('hidden');$('#page-view').classList.add('hidden');
  const cards=getCards();const areas=[...new Set(cards.map(c=>normalize(c.area)).filter(Boolean))].sort();const people=[...new Set(cards.map(c=>normalize(c.responsible||c.person)).filter(Boolean))].sort();
  fillSelect('#area-filter',areas,'Todas las áreas');fillSelect('#person-filter',people,'Todas las personas');fillData('#areas',areas);fillData('#people',people);
  const tabs=$('#status-tabs');tabs.innerHTML='';['',...STATUSES].forEach(s=>{const b=document.createElement('button');b.textContent=s||'Todas';b.className=state.status===s?'active':'';b.onclick=()=>{state.status=s;renderBoard()};tabs.append(b)});
  const area=$('#area-filter').value,person=$('#person-filter').value;const filtered=cards.filter(c=>(!state.status||cardStatus(c)===state.status)&&(!area||normalize(c.area)===area)&&(!person||normalize(c.responsible||c.person)===person));
  const columns=$('#columns');columns.innerHTML='';const statuses=innerWidth<760&&state.status?[state.status]:STATUSES;
  statuses.forEach(status=>{const list=filtered.filter(c=>cardStatus(c)===status);const columnData=pageColumns(state.board?.snapshot).find(c=>normalize(c.name||c.title)===status);const col=document.createElement('section');col.className='column';col.dataset.status=status;col.innerHTML=`<div class="column-head"><i class="dot"></i><strong>${status}</strong><span class="count">${list.length}</span></div><div class="cards"></div>${state.role!=='viewer'&&columnData?'<button class="add-mobile-task" type="button">＋ Nueva tarea</button>':''}`;const h=col.querySelector('.cards');list.sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''))).forEach(c=>h.append(taskCard(c)));const add=col.querySelector('.add-mobile-task');if(add)add.onclick=()=>openNewTask(columnData);columns.append(col)});
  $('#empty').classList.toggle('hidden',!!filtered.length||!state.board);columns.classList.toggle('hidden',!state.board);
}
function renderPage(){
  const page=state.pages.find(p=>String(p.id)===String(state.pageId));if(!page){state.view='board';renderBoard();return}
  const snap=state.workspace?.snapshot||{};const blocks=(snap.blocks||[]).filter(b=>String(b.pageId||b.page_id)===String(page.id));
  const meeting=page._meeting||(snap.meetings||[]).find(m=>String(m.pageId||m.id)===String(page.id));
  $('#board-title').textContent=page.title||page.name||'Página';$('#role-label').textContent=meeting?'REUNIÓN':'APUNTE';
  $('#workload-btn').classList.add('hidden');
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
  const columns=pageColumns(board.snapshot);const first=columns.find(c=>normalize(c.title||c.name)==='Sin empezar')||columns[0];if(!first)return toast('El tablero no tiene columnas');
  const cards=board.snapshot.boardCards||(board.snapshot.boardCards=[]);let position=Math.max(0,...cards.filter(c=>String(c.columnId||c.column_id)===String(first.id)).map(c=>Number(c.position)||0))+1;let added=0;
  host.querySelectorAll('.meeting-task').forEach(row=>{if(!row.querySelector('[data-field="included"]').checked)return;const value=f=>normalize(row.querySelector(`[data-field="${f}"]`).value);const title=value('title');if(!title)return;cards.push({id:crypto.randomUUID(),pageId:board.snapshot.rootPageId||first.pageId||null,columnId:first.id,title:title.toUpperCase(),responsible:value('responsible'),area:value('area'),startDate:'',dueDate:value('dueDate')||'',location:'',details:'',comments:'',estimatedHours:Number(value('estimatedHours'))||0,position:position++,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});added++});
  if(!added)return toast('Selecciona al menos una tarea');
  const next=board.version+1;const result=await api(`/rest/v1/nexo_shared_boards?id=eq.${board.id}&version=eq.${board.version}&select=*`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({snapshot:board.snapshot,version:next,updated_at:new Date().toISOString(),updated_by:state.userId})});
  if(!result.length)throw new Error('El tablero cambió en otro dispositivo. Sincroniza e inténtalo otra vez.');board.version=next;board.updated_at=result[0].updated_at;toast(`${added} tarea${added===1?'':'s'} enviada${added===1?'':'s'} al tablero`);
}
function blockText(b){const v=b.text??b.content??b.value??b.title;if(typeof v==='string')return v;if(Array.isArray(v))return v.map(x=>typeof x==='string'?x:(x.plain_text||x.text||'')).join('');if(v&&typeof v==='object')return v.text||v.value||v.plain_text||'';return''}
function isTrash(p){return !!(p.archived===true||p.archived===1||p.archived==='1'||p.trashed||p.deletedAt||p.inTrash)}
function formatDateTime(v){try{return new Intl.DateTimeFormat('es-BO',{dateStyle:'medium',timeStyle:'short'}).format(new Date(v))}catch{return String(v||'')}}
function taskCard(card){const b=document.createElement('button');b.className='task-card';const person=normalize(card.responsible||card.person),area=normalize(card.area),taskType=normalize(card.taskType||card.type),hours=card.estimatedHours??card.hours;const due=normalize(card.dueDate||card.due);b.innerHTML=`<h4>${escapeHtml(card.title||'SIN TÍTULO')}</h4><div class="meta">${area?`<span class="chip">${escapeHtml(area)}</span>`:''}${taskType?`<span class="chip">${escapeHtml(taskType)}</span>`:''}${person?`<span class="chip person">${escapeHtml(person)}</span>`:''}${hours?`<span class="chip person">${escapeHtml(hours)} h</span>`:''}</div>${due?`<p class="due">Fecha límite · ${formatDate(due)}</p>`:''}`;b.onclick=()=>openTask(card);return b}
function fillSelect(sel,values,label){const e=$(sel),v=e.value;e.innerHTML=`<option value="">${label}</option>`+values.map(x=>`<option>${escapeHtml(x)}</option>`).join('');e.value=values.includes(v)?v:''}
function fillData(sel,values){$(sel).innerHTML=values.map(x=>`<option value="${escapeHtml(x)}">`).join('')}
function openTask(card){state.newCard=false;populateTaskDialog(card)}
function openNewTask(column){const now=new Date().toISOString();const card={id:crypto.randomUUID(),pageId:state.board.snapshot.rootPageId,columnId:column.id,title:'',position:0,responsible:'',area:'',taskType:'',startDate:'',dueDate:'',location:'',details:'',comments:'',estimatedHours:0,createdAt:now,updatedAt:now};state.newCard=true;populateTaskDialog(card)}
function populateTaskDialog(card){state.card=card;$('#task-dialog-title').textContent=state.newCard?'Nueva tarea':(card.title||'Tarea');$('#task-title').value=card.title||'';$('#task-area').value=card.area||'';$('#task-person').value=card.responsible||card.person||'';$('#task-type').value=card.taskType||card.type||'';$('#task-hours').value=card.estimatedHours??card.hours??'';$('#task-start').value=isoDate(card.startDate||card.start);$('#task-due').value=isoDate(card.dueDate||card.due);$('#task-location').value=card.location||'';$('#task-details').value=card.details||card.description||'';$('#task-comments').value=card.comments||'';const columns=pageColumns(state.board?.snapshot,card.pageId||boardPageId(state.board?.snapshot));$('#task-status').innerHTML=columns.map(c=>`<option value="${escapeHtml(c.id)}"${String(card.columnId)===String(c.id)?' selected':''}>${escapeHtml(c.name||c.title)}</option>`).join('');$('#save-task').classList.toggle('hidden',state.role==='viewer');$('#delete-task').classList.toggle('hidden',state.role==='viewer'||state.newCard);['#task-title','#task-area','#task-person','#task-type','#task-hours','#task-start','#task-due','#task-location','#task-details','#task-comments','#task-status'].forEach(s=>$(s).disabled=state.role==='viewer');state.manualTaskBoardId=state.board?.id;state.manualTaskBaseline=readManualTaskFields();$('#task-save-status').textContent='';$('#task-save-status').classList.add('hidden');$('#task-dialog').showModal()}
function buildManualTaskSnapshot(latestSnapshot, original, baseline, draft, isNew) {
  const snapshot=JSON.parse(JSON.stringify(latestSnapshot||{}));
  if(snapshot.boardCards==null)snapshot.boardCards=[];
  if(!Array.isArray(snapshot.boardCards))throw new Error('El tablero no tiene una lista de tareas válida.');
  const cards=snapshot.boardCards;
  const index=cards.findIndex(item=>String(item.id)===String(original.id));
  if(isNew&&index>=0)return {snapshot,changed:false};
  if(!isNew&&index<0)throw new Error('La tarea ya no existe en el tablero. Sincroniza para actualizarlo.');
  const changes=isNew?draft:Object.fromEntries(Object.entries(draft).filter(([key,value])=>value!==baseline[key]));
  if(!isNew&&!Object.keys(changes).length)return {snapshot,changed:false};
  const previous=isNew?original:cards[index];
  const card={...previous,...changes,updatedAt:new Date().toISOString()};
  if(isNew)card.pageId=snapshot.rootPageId||original.pageId;
  if(isNew||String(previous.columnId)!==String(card.columnId)){
    if(!pageColumns(snapshot,card.pageId).some(col=>String(col.id)===String(card.columnId)))throw new Error('El estado seleccionado ya no existe. Sincroniza el tablero.');
    card.position=cards.filter(item=>String(item.columnId)===String(card.columnId)&&String(item.id)!==String(card.id)).reduce((max,item)=>Math.max(max,Number(item.position)||0),-1)+1;
  }
  if(isNew)cards.unshift(card);else cards[index]=card;
  return {snapshot,changed:true};
}
function readManualTaskFields(){
  return {title:normalize($('#task-title').value).toUpperCase(),columnId:$('#task-status').value,area:normalize($('#task-area').value),responsible:normalize($('#task-person').value),taskType:normalize($('#task-type').value),estimatedHours:Number($('#task-hours').value)||0,startDate:$('#task-start').value||'',dueDate:$('#task-due').value||'',location:normalize($('#task-location').value),details:normalize($('#task-details').value),comments:normalize($('#task-comments').value)};
}
async function readLatestManualBoard(boardId){
  return (await api(`/rest/v1/nexo_shared_boards?id=eq.${encodeURIComponent(boardId)}&select=id,owner_id,title,snapshot,version,updated_at&limit=1`))?.[0];
}
async function mirrorSavedManualBoard(boardId){
  for(let attempt=0;attempt<5;attempt++){
    const workspace=(await api(`/rest/v1/nexo_workspaces?user_id=eq.${encodeURIComponent(state.userId)}&select=snapshot,version,updated_at&limit=1`))?.[0];
    if(!workspace)return;
    const board=await readLatestManualBoard(boardId);
    if(!board)throw new Error('El tablero ya no está disponible');
    const snapshot=JSON.parse(JSON.stringify(workspace.snapshot||{}));
    if(!mergeBoardIntoWorkspace(snapshot,board.snapshot))return;
    const result=await api(`/rest/v1/nexo_workspaces?user_id=eq.${encodeURIComponent(state.userId)}&version=eq.${workspace.version}&select=version,updated_at`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({snapshot,version:Number(workspace.version)+1,updated_at:new Date().toISOString()})});
    if(result?.length){state.workspace={...workspace,snapshot,...result[0]};return}
  }
  throw new Error('La sincronización del espacio sigue pendiente.');
}
async function saveTask(){
  if(state.manualSaving)return;
  const boardId=state.manualTaskBoardId;
  const board=state.boards.find(item=>String(item.id)===String(boardId));
  if(!board||board.myRole==='viewer')throw new Error('No tienes permisos para modificar este tablero.');
  const original={...state.card},baseline={...state.manualTaskBaseline},draft=readManualTaskFields(),isNew=state.newCard;
  if(!draft.title)throw new Error('Escribe el nombre de la tarea');
  const button=$('#save-task'),status=$('#task-save-status');
  state.manualSaving=true;button.disabled=true;button.textContent='Guardando…';status.classList.remove('hidden');status.textContent='Guardando y comprobando la última versión…';
  let saved=null;
  try{
    for(let attempt=0;attempt<5&&!saved;attempt++){
      const latest=await readLatestManualBoard(boardId);
      if(!latest)throw new Error('El tablero ya no está disponible');
      const change=buildManualTaskSnapshot(latest.snapshot,original,baseline,draft,isNew);
      if(!change.changed){saved={...board,...latest};break}
      const result=await api(`/rest/v1/nexo_shared_boards?id=eq.${encodeURIComponent(boardId)}&version=eq.${latest.version}&select=*`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({snapshot:change.snapshot,version:Number(latest.version)+1,updated_at:new Date().toISOString(),updated_by:state.userId})});
      if(result?.length)saved={...board,...result[0]};
    }
    if(!saved)throw new Error('El tablero sigue cambiando en otro dispositivo. Tus datos se conservan; pulsa Guardar nuevamente.');
    const index=state.boards.findIndex(item=>String(item.id)===String(boardId));
    if(index>=0)state.boards[index]=saved;
    if(String(state.board?.id)===String(boardId))state.board=saved;
    state.newCard=false;
    $('#task-dialog').close();render();toast('Tarea guardada');
  }finally{
    state.manualSaving=false;button.disabled=false;button.textContent='Guardar cambios';
  }
  try{await mirrorSavedManualBoard(boardId)}catch(error){toast('Tarea guardada en el tablero; sincronización del espacio pendiente.')}
}
async function deleteCurrentTask(){if(state.role==='viewer'||state.newCard)return;if(!confirm(`¿Eliminar definitivamente la tarea “${state.card.title}”?`))return;const cards=state.board.snapshot.boardCards;const index=cards.findIndex(c=>c.id===state.card.id);if(index<0)return;const removed=cards.splice(index,1)[0];const next=state.board.version+1;try{const result=await api(`/rest/v1/nexo_shared_boards?id=eq.${state.board.id}&version=eq.${state.board.version}&select=*`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({snapshot:state.board.snapshot,version:next,updated_at:new Date().toISOString(),updated_by:state.userId})});if(!result.length)throw new Error('El tablero cambió. Sincroniza e inténtalo otra vez.');state.board.version=next;$('#task-dialog').close();render();toast('Tarea eliminada')}catch(e){cards.splice(index,0,removed);throw e}}
function escapeHtml(s){return String(s).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
function isoDate(v){const m=String(v||'').match(/\d{4}-\d{2}-\d{2}/);return m?m[0]:''}
function formatDate(v){const d=isoDate(v);if(!d)return v;const [y,m,day]=d.split('-');return `${day}/${m}/${y}`}
function openDrawer(){$('#drawer').classList.add('open');$('#scrim').classList.add('open')}
function closeDrawer(){$('#drawer').classList.remove('open');$('#scrim').classList.remove('open')}

function openVoiceTask(){state.voiceBlob=null;$('#voice-task-progress').textContent='Presiona grabar y describe la tarea con todos los datos que recuerdes.';$('#voice-task-start').classList.remove('hidden');$('#voice-task-stop').classList.add('hidden');$('#voice-task-analyze').classList.add('hidden');$('#voice-task-audio').classList.add('hidden');$('#voice-task-fields').classList.add('hidden');$('#voice-task-save').classList.add('hidden');$('#voice-board').innerHTML=state.boards.map(board=>`<option value="${escapeHtml(board.id)}"${board.id===state.board?.id?' selected':''}>${escapeHtml(board.title)}</option>`).join('');$('#voice-start').value=new Date().toISOString().slice(0,10);$('#voice-task-dialog').showModal()}
async function startVoiceTask(){const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});state.voiceStream=stream;const preferred=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find(type=>MediaRecorder.isTypeSupported(type));state.voiceRecorder=new MediaRecorder(stream,preferred?{mimeType:preferred}:undefined);state.voiceChunks=[];state.voiceRecorder.ondataavailable=event=>{if(event.data?.size)state.voiceChunks.push(event.data)};state.voiceRecorder.onstop=()=>{state.voiceBlob=new Blob(state.voiceChunks,{type:state.voiceRecorder.mimeType||'audio/webm'});stream.getTracks().forEach(track=>track.stop());const audio=$('#voice-task-audio');audio.src=URL.createObjectURL(state.voiceBlob);audio.classList.remove('hidden');$('#voice-task-analyze').classList.remove('hidden');$('#voice-task-progress').textContent='Audio listo. Presiona Analizar audio.'};state.voiceRecorder.start(1000);$('#voice-task-start').classList.add('hidden');$('#voice-task-stop').classList.remove('hidden');$('#voice-task-progress').textContent='Grabando… menciona tarea, responsable, área, fecha y horas.'}
function stopVoiceTask(){if(state.voiceRecorder?.state==='recording')state.voiceRecorder.stop();$('#voice-task-stop').classList.add('hidden')}
function inferVoiceType(text,fallback=''){const value=normalize(text).toLocaleLowerCase('es');if(/estrat[eé]g/.test(value))return'Estratégica';if(/t[aá]ctic/.test(value))return'Táctica';if(/anal[ií]tic/.test(value))return'Analítica';if(/desarrollo\s+e\s+innovaci[oó]n|innovaci[oó]n/.test(value))return'Desarrollo e innovación';if(/gesti[oó]n\s+y\s+coordinaci[oó]n/.test(value))return'Gestión y coordinación';if(/administrativ/.test(value))return'Administrativa';if(/operativ/.test(value))return'Operativa';const canonical=TASK_TYPES.find(type=>type.toLocaleLowerCase('es')===normalize(fallback).toLocaleLowerCase('es'));if(canonical)return canonical;if(/automat|herramient|aplicaci|innov|desarroll/.test(value))return'Desarrollo e innovación';if(/objetiv|largo plazo|planific/.test(value))return'Estratégica';if(/analiz|indicador|diagn[oó]st|datos/.test(value))return'Analítica';if(/reuni[oó]n|coordina|seguimiento/.test(value))return'Gestión y coordinación';if(/tr[aá]mite|aproba|documenta/.test(value))return'Administrativa';if(/implementar|ejecutar|plan de acci[oó]n/.test(value))return'Táctica';return'Operativa'}
async function analyzeVoiceTask(){if(!state.voiceBlob)throw new Error('Primero graba la tarea');$('#voice-task-progress').textContent='Transcribiendo y completando la tarea…';const form=new FormData();form.append('audio',state.voiceBlob,state.voiceBlob.type.includes('mp4')?'tarea.m4a':'tarea.webm');const transcription=await callNexoAi('transcribe',form,true);const transcript=normalize(transcription.text);if(!transcript)throw new Error('No se detectó voz comprensible');let task={};let partial=false;try{const analyzed=await callNexoAi('tasks',{transcript,meetingDate:new Date().toISOString().slice(0,10)});task=analyzed.tasks?.[0]||{}}catch{partial=true}$('#voice-title').value=normalize(task.title||transcript).toUpperCase();$('#voice-person').value=normalize(task.responsible);$('#voice-area').value=normalize(task.area);$('#voice-type').value=inferVoiceType(transcript,task.taskType);$('#voice-due').value=isoDate(task.dueDate);$('#voice-hours').value=Number(task.estimatedHours)||1;$('#voice-details').value=transcript;$('#voice-task-fields').classList.remove('hidden');$('#voice-task-save').classList.remove('hidden');$('#voice-task-progress').textContent=partial?'Audio transcrito. Completa los datos que falten y guarda la tarea.':'Revisa y edita los datos antes de guardar.'}
async function saveVoiceTask(){const board=state.boards.find(item=>item.id===$('#voice-board').value);if(!board)throw new Error('Selecciona un tablero');const title=normalize($('#voice-title').value).toUpperCase();if(!title)throw new Error('Escribe el nombre de la tarea');const now=new Date().toISOString();const cardId=crypto.randomUUID();let saved=null;for(let attempt=0;attempt<3&&!saved;attempt++){const latest=(await api(`/rest/v1/nexo_shared_boards?id=eq.${encodeURIComponent(board.id)}&select=id,owner_id,title,snapshot,version,updated_at&limit=1`))?.[0];if(!latest)throw new Error('El tablero ya no está disponible');const snapshot=structuredClone(latest.snapshot||{});const columns=pageColumns(snapshot);const column=columns.find(item=>normalize(item.name||item.title)==='Sin empezar')||columns[0];if(!column)throw new Error('El tablero no tiene columnas');const cards=snapshot.boardCards||(snapshot.boardCards=[]);cards.forEach(item=>{if(String(item.columnId)===String(column.id))item.position=Number(item.position||0)+1});cards.unshift({id:cardId,pageId:snapshot.rootPageId,columnId:column.id,title,position:0,responsible:normalize($('#voice-person').value),area:normalize($('#voice-area').value),taskType:normalize($('#voice-type').value),startDate:$('#voice-start').value,dueDate:$('#voice-due').value,location:'',details:normalize($('#voice-details').value),comments:'',estimatedHours:Number($('#voice-hours').value)||0,createdAt:now,updatedAt:now});const next=Number(latest.version||0)+1;const result=await api(`/rest/v1/nexo_shared_boards?id=eq.${encodeURIComponent(board.id)}&version=eq.${latest.version}&select=*`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({snapshot,version:next,updated_at:new Date().toISOString(),updated_by:state.userId})});if(result?.length)saved={...board,...result[0],myRole:board.myRole}}if(!saved)throw new Error('No se pudo guardar después de sincronizar el tablero. Inténtalo nuevamente.');const index=state.boards.findIndex(item=>item.id===saved.id);if(index>=0)state.boards[index]=saved;state.board=saved;state.role=saved.myRole;$('#voice-task-dialog').close();render();toast('Tarea creada por voz');mirrorBoardsToWorkspace().catch(()=>{})}

function workloadValue(card,view){if(view==='area')return normalize(card.area)||'Sin definir';if(view==='person')return normalize(card.responsible||card.person)||'Sin definir';return normalize(card.taskType||card.type)||'Sin definir'}
function fillWorkloadSelect(selector,values,emptyLabel){const select=$(selector);select.innerHTML=`<option value="">${emptyLabel}</option>`+values.map(value=>`<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('')}
function openWorkload(){
  if(!state.board){toast('Selecciona un tablero');return}state.workloadStatuses=[];state.workloadView='area';
  const cards=getCards(),years=[...new Set(cards.map(card=>isoDate(card.dueDate||card.due).slice(0,4)).filter(year=>/^\d{4}$/.test(year)))].sort((a,b)=>b.localeCompare(a));
  const areas=[...new Set(cards.map(card=>normalize(card.area)||'Sin definir'))].sort(),people=[...new Set(cards.map(card=>normalize(card.responsible||card.person)||'Sin definir'))].sort(),types=[...new Set([...TASK_TYPES,...cards.map(card=>normalize(card.taskType||card.type)||'Sin definir')])];
  fillWorkloadSelect('#workload-year',years,'Todos');fillWorkloadSelect('#workload-month',['01','02','03','04','05','06','07','08','09','10','11','12'],'Todos');fillWorkloadSelect('#workload-area',areas,'Todas');fillWorkloadSelect('#workload-person',people,'Todas');fillWorkloadSelect('#workload-type',types,'Todos');
  const statusHost=$('#workload-statuses');statusHost.innerHTML='';['',...STATUSES.filter(status=>status!=='Archivada')].forEach(status=>{const button=document.createElement('button');button.type='button';button.textContent=status||'Todas';button.onclick=()=>{if(!status)state.workloadStatuses=[];else state.workloadStatuses=state.workloadStatuses.includes(status)?state.workloadStatuses.filter(item=>item!==status):[...state.workloadStatuses,status];renderWorkload()};statusHost.append(button)});
  document.querySelectorAll('#workload-tabs button').forEach(button=>button.classList.toggle('active',button.dataset.view===state.workloadView));renderWorkload();$('#workload-dialog').showModal();
}
function renderWorkload(){
  const year=$('#workload-year').value,month=$('#workload-month').value,area=$('#workload-area').value,person=$('#workload-person').value,type=$('#workload-type').value;
  const cards=getCards().filter(card=>cardStatus(card)!=='Archivada'&&(!state.workloadStatuses.length||state.workloadStatuses.includes(cardStatus(card)))&&(!year||isoDate(card.dueDate||card.due).startsWith(`${year}-`))&&(!month||isoDate(card.dueDate||card.due).slice(5,7)===month)&&(!area||(normalize(card.area)||'Sin definir')===area)&&(!person||(normalize(card.responsible||card.person)||'Sin definir')===person)&&(!type||(normalize(card.taskType||card.type)||'Sin definir')===type));
  document.querySelectorAll('#workload-statuses button').forEach((button,index)=>button.classList.toggle('active',index===0?!state.workloadStatuses.length:state.workloadStatuses.includes(button.textContent)));
  const totals=new Map();cards.forEach(card=>{const label=workloadValue(card,state.workloadView);totals.set(label,(totals.get(label)||0)+(Number(card.estimatedHours??card.hours)||0))});const rows=[...totals].map(([label,hours])=>({label,hours})).sort((a,b)=>b.hours-a.hours||a.label.localeCompare(b.label));const total=rows.reduce((sum,row)=>sum+row.hours,0);$('#workload-total').textContent=`${total.toLocaleString('es-BO')} horas`;
  $('#workload-ranking').innerHTML=rows.length?rows.map((row,index)=>{const percent=total?row.hours/total*100:0;return`<div class="workload-row"><span class="workload-rank">${index+1}</span><div><strong>${escapeHtml(row.label)}</strong><div class="workload-bar"><i style="width:${percent}%"></i></div></div><b class="workload-hours">${row.hours.toLocaleString('es-BO')} h</b><span class="workload-percent">${percent.toLocaleString('es-BO',{maximumFractionDigits:1})}%</span></div>`}).join(''):'<p class="workload-empty">No hay tareas con horas estimadas para estos filtros.</p>';
}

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
  let lastError=null;
  for(let attempt=0;attempt<3;attempt++){
    const headers={apikey:SUPABASE_KEY,Authorization:`Bearer ${state.session.access_token}`};if(!isForm)headers['Content-Type']='application/json';
    try{const res=await fetch(`${SUPABASE_URL}/functions/v1/nexo-ai?action=${action}`,{method:'POST',headers,body:isForm?body:JSON.stringify(body)});const data=await res.json().catch(()=>({}));if(res.ok)return data;if(res.status===401&&state.session?.refresh_token){await refresh();continue}lastError=new Error(data.error||`No se pudo procesar el audio (error ${res.status})`);if(res.status!==429&&res.status<500)throw lastError}catch(error){lastError=error;if(attempt===2)throw error}
    await new Promise(resolve=>setTimeout(resolve,700*(attempt+1)));
  }
  throw lastError||new Error('No se pudo procesar el audio');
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

$('#login-form').onsubmit=async e=>{e.preventDefault();$('#login-error').textContent='';try{await signIn($('#email').value,$('#password').value);await start()}catch(err){$('#login-error').textContent=err.message}};
$('#logout').onclick=async()=>{try{await window.nexoDisablePush?.()}catch(e){toast('No se pudo desactivar el registro remoto; se intentó cancelar en el dispositivo.')}finally{logout()}};$('#menu-btn').onclick=openDrawer;$('#close-drawer').onclick=closeDrawer;$('#scrim').onclick=closeDrawer;$('#sync-btn').onclick=async()=>{try{await loadBoards();toast('Sincronizado')}catch(e){toast(e.message)}};
$('#workload-btn').onclick=openWorkload;['#workload-year','#workload-month','#workload-area','#workload-person','#workload-type'].forEach(selector=>$(selector).onchange=renderWorkload);document.querySelectorAll('#workload-tabs button').forEach(button=>button.onclick=()=>{state.workloadView=button.dataset.view;document.querySelectorAll('#workload-tabs button').forEach(item=>item.classList.toggle('active',item===button));renderWorkload()});
$('#voice-task-btn').onclick=openVoiceTask;$('#voice-task-start').onclick=async()=>{try{await startVoiceTask()}catch(error){toast(error.message)}};$('#voice-task-stop').onclick=stopVoiceTask;$('#voice-task-analyze').onclick=async()=>{try{await analyzeVoiceTask()}catch(error){$('#voice-task-progress').textContent=error.message}};$('#voice-task-save').onclick=async()=>{try{await saveVoiceTask()}catch(error){$('#voice-task-progress').textContent=error.message}};
$('#record-btn').onclick=openMeetingDialog;$('#start-recording').onclick=async()=>{try{await beginRecording()}catch(e){toast(e.message)}};$('#stop-recording').onclick=finishRecording;$('#transcribe-recording').onclick=async()=>{try{await transcribeMeeting()}catch(e){$('#meeting-progress').textContent=e.message}};$('#generate-meeting-tasks').onclick=async()=>{try{await generateMeetingTasks()}catch(e){$('#meeting-progress').textContent=e.message}};$('#save-meeting').onclick=async()=>{try{await saveMeeting()}catch(e){$('#meeting-progress').textContent=e.message}};$('#close-meeting').onclick=()=>{if(state.recorder?.state==='recording')finishRecording()};
$('#area-filter').onchange=renderBoard;$('#person-filter').onchange=renderBoard;
$('#task-form').onsubmit=async e=>{if(state.manualSaving){e.preventDefault();return}if(e.submitter?.value==='cancel')return;e.preventDefault();try{await saveTask()}catch(err){const status=$('#task-save-status');status.textContent=err.message||'No se pudo guardar';status.classList.remove('hidden');toast(status.textContent)}};
$('#task-dialog').addEventListener('cancel',e=>{if(state.manualSaving)e.preventDefault()});
$('#delete-task').onclick=async()=>{try{await deleteCurrentTask()}catch(err){toast(err.message)}};
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();state.deferred=e;$('#install-btn').classList.remove('hidden')});$('#install-btn').onclick=async()=>{if(state.deferred){state.deferred.prompt();await state.deferred.userChoice;state.deferred=null;$('#install-btn').classList.add('hidden')}};
async function start(){if(!state.session)return;$('#login').classList.add('hidden');$('#app').classList.remove('hidden');try{await loadBoards()}catch(e){if(/sesión/i.test(e.message))return;toast('No se pudieron cargar los tableros')}}
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js?v=30').then(registration=>registration.update()));
try{state.session=JSON.parse(localStorage.getItem('nexo_session'));state.userId=state.session&&decodeUser(state.session.access_token)}catch{}start();
