// Generated from NEXO Desktop. Run node scripts/build-domain.mjs after changes to Desktop formulas.
;(()=>{
function boliviaToday(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value)
  const part = type => parts.find(item => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

const clean = value => String(value ?? '').trim()
const norm = value => clean(value).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')
const DASHBOARD_STATUS = Object.freeze({
  pending: 'Sin empezar', progress: 'En curso', done: 'Lista', archived: 'Archivada', other: 'Otro',
})

function statusKey(value) {
  const key = norm(value)
  if (key.includes('sin empezar') || key === 'pendiente') return 'pending'
  if (key.includes('curso') || key.includes('progreso')) return 'progress'
  if (key === 'lista' || key.includes('complet') || key.includes('terminad')) return 'done'
  if (key.includes('archiv')) return 'archived'
  return 'other'
}
const unique = values => [...new Set(values.map(clean).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'))
const number = value => Number.isFinite(Number(value)) ? Number(value) : 0
const percent = (part, total) => total ? Math.round(part * 1000 / total) / 10 : 0
const isoDay = value => /^\d{4}-\d{2}-\d{2}/.test(String(value || '')) ? String(value).slice(0, 10) : ''
const daysBetween = (from, to) => Math.max(0, Math.floor((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86400000))

function normalizeDashboardFilters(filters = {}) {
  const list = value => Array.isArray(value) ? unique(value).slice(0, 200) : []
  return {
    boardIds: list(filters.boardIds), statuses: list(filters.statuses), areas: list(filters.areas),
    people: list(filters.people), types: list(filters.types), priorities: list(filters.priorities), from: isoDay(filters.from), to: isoDay(filters.to),
  }
}

function taskMatches(task, filters) {
  if (filters.boardIds.length && !filters.boardIds.includes(task.pageId)) return false
  if (filters.statuses.length && !filters.statuses.includes(statusKey(task.status))) return false
  if (filters.areas.length && !filters.areas.includes(clean(task.area))) return false
  if (filters.people.length && !filters.people.includes(clean(task.responsible))) return false
  if (filters.types.length && !filters.types.includes(clean(task.taskType))) return false
  if (filters.priorities.length && !filters.priorities.includes(clean(task.priority) || 'Sin definir')) return false
  const date = isoDay(task.dueDate || task.startDate || task.createdAt)
  if (filters.from && (!date || date < filters.from)) return false
  if (filters.to && (!date || date > filters.to)) return false
  return true
}

function groupTasks(tasks, field) {
  const groups = new Map()
  for (const task of tasks) {
    const name = clean(task[field]) || 'Sin definir'
    const row = groups.get(name) || { name, count: 0, hours: 0, active: 0, overdue: 0, completed: 0 }
    row.count++; row.hours += number(task.estimatedHours)
    if (['pending', 'progress', 'other'].includes(task.statusKey)) row.active++
    if (task.isOverdue) row.overdue++
    if (task.statusKey === 'done') row.completed++
    groups.set(name, row)
  }
  return [...groups.values()].sort((a, b) => b.hours - a.hours || b.count - a.count || a.name.localeCompare(b.name, 'es'))
}


function summary(allTasks,boards,inputFilters,options){const {today,observedAt}=options,historyRecorded=0
  const filters = normalizeDashboardFilters(inputFilters)
  const tasks = allTasks.filter(task => taskMatches(task, filters)).map(task => {
    const key = statusKey(task.status), due = isoDay(task.dueDate), created = isoDay(task.createdAt) || today
    const active = ['pending', 'progress', 'other'].includes(key)
    return { ...task, priority: clean(task.priority) || 'Sin definir', statusKey: key, boardPath: task.parentTitle ? `${task.parentTitle} › ${task.boardTitle}` : task.boardTitle,
      isOverdue: Boolean(active && due && due < today), dueSoon: Boolean(active && due && due >= today && daysBetween(today, due) <= 7), ageDays: daysBetween(created, today) }
  })
  const count = key => tasks.filter(task => task.statusKey === key).length
  const active = tasks.filter(task => ['pending', 'progress', 'other'].includes(task.statusKey))
  const overdue = tasks.filter(task => task.isOverdue)
  const done = count('done')
  const activeEstimatedHours=Math.round(active.reduce((sum,task)=>sum+number(task.estimatedHours),0)*10)/10
  const kpis = { total: tasks.length, active: active.length, pending: count('pending'), progress: count('progress'),
    completed: done, archived: count('archived'), overdue: overdue.length, dueSoon: tasks.filter(task => task.dueSoon).length,
    estimatedHours: Math.round(tasks.reduce((sum, task) => sum + number(task.estimatedHours), 0) * 10) / 10, activeEstimatedHours,
    completionRate: percent(done, tasks.length - count('archived')), overdueRate: percent(overdue.length, active.length),
    withoutOwner: tasks.filter(task => !clean(task.responsible)).length,
    urgentPending: active.filter(task=>task.priority==='Urgente').length,
    highOverdue: overdue.filter(task=>['Urgente','Alta'].includes(task.priority)).length }
  const agingNames = ['0–7 días', '8–30 días', '31–60 días', 'Más de 60 días']
  const aging = agingNames.map(name => ({ name, count: 0, hours: 0 }))
  for (const task of active) { const index = task.ageDays <= 7 ? 0 : task.ageDays <= 30 ? 1 : task.ageDays <= 60 ? 2 : 3; aging[index].count++; aging[index].hours += number(task.estimatedHours) }
  const commitments = Array.isArray(options.commitments) ? options.commitments.filter(item => !filters.people.length || filters.people.includes(clean(item.responsible))).filter(item => !filters.areas.length || filters.areas.includes(clean(item.area))) : []
  const commitmentSummary = { total: commitments.length, open: commitments.filter(item => item.state === 'open').length,
    overdue: commitments.filter(item => item.state === 'overdue').length, done: commitments.filter(item => item.state === 'done').length,
    unlinked: commitments.filter(item => item.state === 'unlinked').length }

  const areas=unique(allTasks.map(task=>task.area)),canonical=new Map([['rmt','RTM'],['por definir','Sin definir']]),consistencySuggestions=areas.flatMap(value=>{const target=canonical.get(norm(value));return target&&value!==target?[{field:'area',from:value,to:target,count:allTasks.filter(task=>clean(task.area)===value).length}]:[]})
  return { generatedAt: observedAt, today, filters, kpis, tasks, historyRecorded,consistencySuggestions,
    groups: { areas: groupTasks(tasks, 'area'), people: groupTasks(tasks, 'responsible'), types: groupTasks(tasks, 'taskType'), statuses: groupTasks(tasks, 'status'), priorities: groupTasks(tasks, 'priority') },
    aging, evolution: historyEvolution(options.observations||[],filters), commitmentSummary, commitments: commitments.slice(0, 500),
    options: { boards, areas, people: unique(allTasks.map(task => task.responsible)), types: unique(allTasks.map(task => task.taskType)), priorities: unique(['Sin definir', ...allTasks.map(task => task.priority)]), statuses: ['pending', 'progress', 'done', 'archived'] } }
}


function historyEvolution(rows,filters){
  if (!rows.length) return { availableFrom: '', limited: true, points: [] }
  const filtered = rows.filter(row => taskMatches({ ...row, startDate: '', createdAt: row.observedAt }, filters))
  const byDay = new Map()
  for (const row of filtered) {
    const day = isoDay(row.observedAt), map = byDay.get(day) || new Map()
    map.set(row.taskId, row); byDay.set(day, map)
  }
  const state = new Map(), points = []
  for (const day of [...byDay.keys()].sort()) {
    for (const [id, row] of byDay.get(day)) state.set(id, row)
    const point = { date: day, pending: 0, progress: 0, done: 0, archived: 0, other: 0, hours: 0 }
    for (const row of state.values()) { point[statusKey(row.status)]++; point.hours += number(row.estimatedHours) }
    points.push(point)
  }
  return { availableFrom: isoDay(rows[0].observedAt), limited: true, points: points.slice(-180) }
}


const followup=(()=>{function decode(s){try{return new TextDecoder().decode(Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0)))}catch{return ''}}
// A durable explicit origin marker in the existing card details field. No title-based automatic linking.
const prefix='NEXO_ORIGEN_REUNION: '
const key=(pageId,taskId)=>JSON.stringify([pageId,taskId])
const encode=s=>btoa(String.fromCharCode(...new TextEncoder().encode(s))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
const cleanId=s=>typeof s==='string'&&s.length>0&&s.length<=200
const norm=s=>String(s??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/g,' ').trim()
function originMarker(pageId,taskId){if(!cleanId(pageId)||!cleanId(taskId))throw Error('Origen de reunión inválido.');return prefix+encode(pageId)+'/'+encode(taskId)}
function readOrigin(details){
 const lines=String(details??'').split(/\r?\n/).filter(s=>s.startsWith(prefix));if(lines.length!==1)return null
 const m=/^NEXO_ORIGEN_REUNION: ([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/.exec(lines[0]);if(!m)return null
 const pageId=decode(m[1]),taskId=decode(m[2]);return cleanId(pageId)&&cleanId(taskId)&&originMarker(pageId,taskId)===lines[0]?{pageId,taskId}:null
}
function readTasks(value){try{const data=JSON.parse(value);return Array.isArray(data)?data.filter(t=>t&&typeof t.title==='string'&&t.title.trim()):[]}catch{return []}}


function followupState(card,today){if(card.boardArchived||norm(card.status)==='archivada')return 'archived';if(norm(card.status)==='lista')return 'done';if(/^\d{4}-\d{2}-\d{2}$/.test(card.dueDate)&&card.dueDate<today)return 'overdue';return 'open'}
const todayBO=()=>new Date(Date.now()-14400000).toISOString().slice(0,10)
function listMeetingFollowup(allCards,active,today){
 const links=new Map(),candidates=new Map();for(const c of allCards){const origin=readOrigin(c.details);if(origin){const k=key(origin.pageId,origin.taskId);const group=links.get(k)||[];group.push(c);links.set(k,group)}else if(!String(c.details??'').includes(prefix)&&!c.boardArchived&&norm(c.status)!=='archivada'){const k=norm(c.title);const group=candidates.get(k)||[];group.push(c);candidates.set(k,group)}}
 const rows=[];const seen=new Set();const meetingMap=new Map(active.map(m=>[m.pageId,m]));
 const base=(m,t)=>({pageId:m.pageId,meetingTitle:m.meetingTitle,meetingDate:m.meetingDate,taskId:cleanId(t.id)?t.id:'',title:t.title,responsible:t.responsible||'',area:t.area||'',priority:t.priority||'Sin definir',dueDate:t.dueDate||''})
 const cardRow=(b,c)=>({...b,title:c.title,responsible:c.responsible,area:c.area,priority:c.priority||'Sin definir',dueDate:c.dueDate,cardId:c.id,boardId:c.boardId,boardTitle:c.boardTitle,column:c.status,state:followupState(c,today),candidates:[]})
 for(const m of active)for(const t of readTasks(m.tasksJson)){const b=base(m,t),k=key(m.pageId,b.taskId);if(b.taskId&&seen.has(k))continue;if(b.taskId)seen.add(k);const group=b.taskId?links.get(k):null;if(group?.length){for(const c of group)rows.push(cardRow(b,c))}else rows.push({...b,cardId:'',boardId:'',boardTitle:'',column:'',state:'unlinked',candidates:b.taskId?(candidates.get(norm(t.title))||[]).slice(0,30).map(c=>({id:c.id,title:c.title,boardTitle:c.boardTitle,responsible:c.responsible,status:c.status})):[]})}
 // Keep already-created tasks visible even if a new AI extraction replaced the original suggestion.
 for(const [k,group] of links){if(seen.has(k))continue;const [pageId,taskId]=JSON.parse(k),m=meetingMap.get(pageId);if(!m)continue;for(const c of group)rows.push(cardRow(base(m,{id:taskId,title:c.title}),c))}
 return rows
}
return listMeetingFollowup})()
const alerts=(()=>{
const clean=value=>String(value??'').trim()
const isoDay=value=>/^\d{4}-\d{2}-\d{2}/.test(String(value||''))?String(value).slice(0,10):''
const dayMs=86400000
const days=(from,to)=>Math.max(0,Math.floor((Date.parse(`${to}T12:00:00Z`)-Date.parse(`${from}T12:00:00Z`))/dayMs))
const addDays=(date,count)=>new Date(Date.parse(`${date}T12:00:00Z`)+count*dayMs).toISOString().slice(0,10)
const uniq=values=>[...new Set(values.filter(Boolean))]

const DEFAULT_ALERT_SETTINGS=Object.freeze({
  overdue:true,dueSoon:true,stale:true,capacity:true,commitments:true,quality:true,
  dailySummary:true,weeklySummary:true,popups:true,sound:true,
  dueSoonDays:7,staleDays:15,evaluationMinutes:5,
  workStart:'07:30',workEnd:'18:30',quietStart:'19:00',quietEnd:'07:30',workDays:[1,2,3,4,5],
  dailyTime:'07:45',weeklyDay:5,weeklyTime:'16:00',capacityByPerson:{},
  dailyAreas:[],dailyContent:{overdue:true,today:true,dueSoon:true,commitments:true,outlook:true,priorities:true},
  notifyTypes:{overdue:true,due_soon:true,stale:true,capacity:true,commitment:true,quality:false,daily_summary:true,weekly_summary:true},
  maxNotificationsPerHour:3,
})
function taskRecord(task){return {kind:'task',id:task.id,pageId:task.pageId,title:task.title,responsible:task.responsible||'',area:task.area||'',board:task.boardPath||task.boardTitle||'',dueDate:task.dueDate||'',status:task.status||'',priority:task.priority||'Sin definir',hours:Number(task.estimatedHours||0)}}
function meetingRecord(item){return {kind:'meeting',id:item.pageId,pageId:item.pageId,title:item.meetingTitle,taskId:item.taskId,taskTitle:item.title,responsible:item.responsible||'',area:item.area||'',dueDate:item.dueDate||'',cardId:item.cardId||'',boardId:item.boardId||''}}
function candidate(key,type,importance,description,records,condition){return{key,type,importance,description,records,condition}}
return (snapshot,commitments,today,rules)=>{const settings={...DEFAULT_ALERT_SETTINGS,...rules.settings},history=new Map(rules.evidence||[]),active=snapshot.tasks.filter(t=>['pending','progress','other'].includes(t.statusKey)),candidates=[]
  if(settings.overdue)for(const task of active.filter(t=>t.dueDate&&t.dueDate<today))candidates.push(candidate(`overdue:${task.id}`,'overdue','critical',`${task.title} tiene ${days(task.dueDate,today)} día(s) de retraso.`,[taskRecord(task)],{dueDate:task.dueDate,status:task.status,priority:task.priority||'Sin definir',daysLate:days(task.dueDate,today)}))
  if(settings.dueSoon)for(const task of active.filter(t=>t.dueDate&&t.dueDate>=today&&t.dueDate<=addDays(today,settings.dueSoonDays)))candidates.push(candidate(`due:${task.id}`,'due_soon',task.dueDate===today||task.priority==='Urgente'?'critical':'preventive',task.dueDate===today?`${task.title} vence hoy.`:`${task.title} vence en ${days(today,task.dueDate)} día(s).`,[taskRecord(task)],{dueDate:task.dueDate,priority:task.priority||'Sin definir',window:settings.dueSoonDays}))
  if(settings.stale)for(const task of active){
    const evidence=history.get(task.id),old=task.ageDays>=settings.staleDays
    if(!old)continue
    const enough=evidence&&days(isoDay(evidence.first),today)>=settings.staleDays
    const unchanged=enough&&days(isoDay(evidence.lastStatusChange),today)>=settings.staleDays
    if(unchanged)candidates.push(candidate(`stale:${task.id}`,'stale','preventive',`${task.title} permanece ${days(isoDay(evidence.lastStatusChange),today)} días sin cambio de estado registrado.`,[taskRecord(task)],{lastStatusChange:evidence.lastStatusChange,threshold:settings.staleDays,evidence:'sufficient'}))
    else if(!enough)candidates.push(candidate(`old:${task.id}`,'old_task','informative',`${task.title} es antigua, pero el historial local aún no permite afirmar que no tuvo avances.`,[taskRecord(task)],{ageDays:task.ageDays,threshold:settings.staleDays,evidence:'insufficient'}))
  }
  if(settings.capacity){
    const capacities=Object.entries(settings.capacityByPerson)
    if(!capacities.length)candidates.push(candidate('capacity:missing','capacity','informative','Configura la capacidad semanal por responsable para evaluar posibles excesos sin asumir sobrecarga.',[],{evidence:'insufficient'}))
    for(const [person,capacity] of capacities){const rows=active.filter(t=>clean(t.responsible)===person&&t.dueDate>=today&&t.dueDate<=addDays(today,6)),hours=rows.reduce((s,t)=>s+Number(t.estimatedHours||0),0);if(hours>capacity)candidates.push(candidate(`capacity:${person}`,'capacity',hours>capacity*1.25?'critical':'preventive',`${person} tiene ${hours.toFixed(1)} h planificadas en 7 días frente a ${capacity} h de capacidad configurada.`,rows.map(taskRecord),{person,hours,capacity,windowDays:7}))}
  }
  if(settings.commitments)for(const item of commitments){
    if(item.state==='overdue'&&!snapshot.tasks.some(t=>t.id===item.cardId&&t.isOverdue))candidates.push(candidate(`commitment-overdue:${item.pageId}:${item.taskId}`,'commitment','critical',`Compromiso vencido: ${item.title}`,[meetingRecord(item)],{state:item.state,dueDate:item.dueDate}))
    if(item.state==='unlinked')candidates.push(candidate(`commitment-unlinked:${item.pageId}:${item.taskId}`,'commitment','informative',`Sugerencia de reunión aún no vinculada: ${item.title}`,[meetingRecord(item)],{state:'suggestion_unlinked'}))
    if(item.state==='open'&&!clean(item.responsible))candidates.push(candidate(`commitment-owner:${item.pageId}:${item.taskId}`,'commitment','preventive',`Compromiso sin responsable confirmado: ${item.title}`,[meetingRecord(item)],{missing:'responsible'}))
    if(item.state==='open'&&!isoDay(item.dueDate))candidates.push(candidate(`commitment-date:${item.pageId}:${item.taskId}`,'commitment','preventive',`Compromiso sin fecha límite: ${item.title}`,[meetingRecord(item)],{missing:'dueDate'}))
  }
  if(settings.quality)for(const task of active){const missing=[];if(!clean(task.responsible))missing.push('responsable');if(!clean(task.area))missing.push('área');if(!isoDay(task.dueDate))missing.push('fecha límite');if(!clean(task.taskType))missing.push('clasificación');if(!(Number(task.estimatedHours)>0))missing.push('estimación de horas');if(missing.length)candidates.push(candidate(`quality:${task.id}`,'quality','informative',`${task.title}: falta ${missing.join(', ')}.`,[taskRecord(task)],{missing}))}
const states=new Map(rules.states||[]),rank={critical:0,preventive:1,informative:2};return candidates.map(c=>{const old=states.get(c.key);const unchanged=old&&old.importance===c.importance&&old.condition===JSON.stringify(c.condition);return {...c,id:c.key,state:unchanged||old?.state==='snoozed'?old.state:'pending',updatedAt:old?.updatedAt||''}}).sort((a,b)=>rank[a.importance]-rank[b.importance]||b.updatedAt.localeCompare(a.updatedAt))}})()
const report=(()=>{
const clean=value=>String(value??'').trim()
const iso=value=>/^\d{4}-\d{2}-\d{2}/.test(String(value||''))?String(value).slice(0,10):''
const safeJson=(value,fallback)=>{try{return JSON.parse(value)}catch{return fallback}}
const pct=(part,total)=>total?Math.round(part*1000/total)/10:null
const dayMs=86400000
const days=(from,to)=>Math.max(0,Math.floor((Date.parse(`${to}T12:00:00Z`)-Date.parse(`${from}T12:00:00Z`))/dayMs))
const addDays=(date,count)=>new Date(Date.parse(`${date}T12:00:00Z`)+count*dayMs).toISOString().slice(0,10)
const unique=values=>[...new Set(values.map(clean).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'))

const REPORT_FORMULAS=Object.freeze({
  total:'Tareas incluidas por los filtros y con actividad temporal en el período.',
  completed:'Estado Lista/completada al cierre del informe.',
  pending:'Estados Sin empezar, En curso u Otro al cierre del informe.',
  overdue:'Tarea pendiente con fecha límite anterior a la fecha final del informe.',
  completionRate:'Completadas / total no archivado × 100.',
  onTimeRate:'Completadas con fecha límite y fecha de última actualización no posterior a la fecha límite / completadas con ambas fechas × 100.',
  averageDelayDays:'Promedio de días de retraso de tareas vencidas activas y completadas fuera de plazo con fechas suficientes.',
  createdDuring:'Fecha de creación incluida entre fecha desde y hasta.',
  completedDuring:'Tarea completada cuya última actualización está incluida entre fecha desde y hasta. Se usa la mejor evidencia histórica disponible.',
  meetings:'Reuniones registradas en NEXO cuya fecha de creación está dentro del período.',
  commitments:'Compromisos identificados en reuniones incluidas en el alcance; pendientes excluyen completados y archivados.',
  criticalAlerts:'Alertas inteligentes críticas que continúan pendientes.',
})
function normalizeReportFilters(input={}){
  const list=value=>Array.isArray(value)?unique(value).slice(0,200):[]
  const from=iso(input.from),to=iso(input.to)
  return{from,to:to||from,areas:list(input.areas),people:list(input.people),boardIds:list(input.boardIds),types:list(input.types),statuses:list(input.statuses),priorities:list(input.priorities)}
}

function temporalMatch(task,filters){
  if(!filters.from&&!filters.to)return true
  const dates=[task.createdAt,task.updatedAt,task.startDate,task.dueDate].map(iso).filter(Boolean)
  return dates.some(date=>(!filters.from||date>=filters.from)&&(!filters.to||date<=filters.to))
}

function group(rows,field){
  const map=new Map()
  for(const task of rows){const name=clean(task[field])||'Sin definir',row=map.get(name)||{name,total:0,completed:0,pending:0,overdue:0,completionRate:null};row.total++;if(task.statusKey==='done')row.completed++;else if(task.statusKey!=='archived')row.pending++;if(task.reportOverdue)row.overdue++;row.completionRate=pct(row.completed,row.total);map.set(name,row)}
  return[...map.values()].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,'es'))
}


return (snapshot,input,dependencies)=>{const filters=normalizeReportFilters(input),today=dependencies.today,end=filters.to||today
  const tasks=snapshot.tasks.filter(task=>temporalMatch(task,filters)).filter(task=>!filters.priorities.length||filters.priorities.includes(clean(task.priority)||'Sin definir')).map(task=>{
    const due=iso(task.dueDate),updated=iso(task.updatedAt),reportOverdue=task.statusKey!=='done'&&task.statusKey!=='archived'&&Boolean(due&&due<end)
    const completedLate=task.statusKey==='done'&&Boolean(due&&updated&&updated>due)
    return{...task,priority:clean(task.priority)||'Sin definir',reportOverdue,delayDays:reportOverdue?days(due,end):completedLate?days(due,updated):0,hasDelayEvidence:Boolean(reportOverdue||completedLate)}
  })
  const active=tasks.filter(task=>!['done','archived'].includes(task.statusKey)),completed=tasks.filter(task=>task.statusKey==='done'),nonArchived=tasks.filter(task=>task.statusKey!=='archived')
  const onTimeEvidence=completed.filter(task=>iso(task.dueDate)&&iso(task.updatedAt)),onTime=onTimeEvidence.filter(task=>iso(task.updatedAt)<=iso(task.dueDate))
  const delayEvidence=tasks.filter(task=>task.hasDelayEvidence)
  const meetings=dependencies.meetings.filter(row=>(!filters.from||iso(row.createdAt)>=filters.from)&&(!filters.to||iso(row.createdAt)<=filters.to)),meetingIds=new Set(meetings.map(row=>row.pageId))
  const commitments=(dependencies.commitments||[]).filter(item=>meetingIds.has(item.pageId)||(!meetingIds.size&&(!filters.from&&!filters.to))).filter(item=>!filters.areas.length||filters.areas.includes(clean(item.area))).filter(item=>!filters.people.length||filters.people.includes(clean(item.responsible)))
  const alerts=(dependencies.alerts||[]).filter(item=>item.state==='pending')
  const indicators={
    total:tasks.length,completed:completed.length,pending:active.length,overdue:tasks.filter(task=>task.reportOverdue).length,
    completionRate:pct(completed.length,nonArchived.length),onTimeRate:pct(onTime.length,onTimeEvidence.length),
    averageDelayDays:delayEvidence.length?Math.round(delayEvidence.reduce((sum,task)=>sum+task.delayDays,0)*10/delayEvidence.length)/10:null,
    createdDuring:tasks.filter(task=>{const date=iso(task.createdAt);return date&&(!filters.from||date>=filters.from)&&(!filters.to||date<=filters.to)}).length,
    completedDuring:completed.filter(task=>{const date=iso(task.updatedAt);return date&&(!filters.from||date>=filters.from)&&(!filters.to||date<=filters.to)}).length,
    meetings:meetings.length,commitments:commitments.length,commitmentsPending:commitments.filter(item=>!['done','archived'].includes(item.state)).length,
    criticalAlerts:alerts.filter(item=>item.importance==='critical').length,
  }
  return{generatedAt:dependencies.observedAt,today,filters,indicators,tasks,meetings:meetings.map(({tasksJson,...row})=>row),commitments,alerts:alerts.slice(0,200),groups:{areas:group(tasks,'area'),people:group(tasks,'responsible'),types:group(tasks,'taskType'),statuses:group(tasks,'status'),priorities:group(tasks,'priority')},options:{boards:snapshot.options.boards,areas:snapshot.options.areas,people:snapshot.options.people,types:snapshot.options.types,statuses:snapshot.options.statuses,priorities:unique(['Sin definir',...tasks.map(task=>task.priority)])},formulas:REPORT_FORMULAS}
}})()

// Accept only a card's own board. A shared ancestor can repeat a descendant's cards.
function readBoards(boards,pages,uid){
 const pagesById=new Map(pages.map(p=>[p.id,p])),index=new Map(),options=[],repeated=new Set()
 function available(p){
   const seen=new Set()
   while(p){if(seen.has(p.id)||p.archived===true||Number(p.archived)===1||p.deletedAt||p.trashed||p.inTrash)return false
     seen.add(p.id);p=pagesById.get(p.parentId)}
   return true
 }
 for(const board of boards){
   const p=pagesById.get(board.id),s=board.snapshot||{}
   if((board.owner_id===uid&&(!p||p.kind!=='board'))||!available(p)||s.rootPageId!==board.id)continue
   const parent=pagesById.get(p?.parentId),title=p?.title||board.title,parentTitle=parent?.title||''
   options.push({id:board.id,title,path:parentTitle?parentTitle+' › '+title:title})
   const columns=new Map((s.boardColumns||[]).map(c=>[c.id,c.name]))
   for(const card of s.boardCards||[]){
     if(card.pageId!==board.id||!columns.has(card.columnId))continue
     if(index.has(card.id)){repeated.add(card.id);continue}
     const {id,pageId,columnId,title:taskTitle,responsible='',area='',taskType='',priority='',startDate='',dueDate='',estimatedHours=0,createdAt,updatedAt,details}=card
     index.set(id,{id,pageId,columnId,title:taskTitle,responsible,area,taskType,priority,startDate,dueDate,estimatedHours,createdAt,updatedAt,
       boardTitle:title,parentTitle,status:columns.get(columnId),details})
   }
 }
 const cards=[...index.values()].sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))||(a.id<b.id?-1:1))
 return {cards,options,repeated:[...repeated]}
}
function calculate({boards,pages,uid,meetings=[],rules={},filters={},at=new Date().toISOString()}){
 const observedAt=at,today=boliviaToday(new Date(at))
 const {cards,options,repeated}=readBoards(boards,pages,uid)
 const valid=meetings.filter(m=>!m.archived)
 const commitments=followup(cards.map(c=>({...c,boardId:c.pageId})),valid.map(m=>({pageId:m.pageId,meetingTitle:m.title,meetingDate:m.createdAt,tasksJson:JSON.stringify(m.tasks||[])})),today)
 const tasks=cards.map(({details,...t})=>t)
 const config={today,observedAt,commitments,observations:rules.observations}
 const all=summary(tasks,options,{},config)
 const dashboard=summary(tasks,options,filters,config)
 const notices=alerts(all,commitments,today,rules)
 const ids=new Set(dashboard.tasks.map(t=>t.id))
 const match=a=>a.records.length?a.records.some(r=>r.kind==='task'?ids.has(r.id):dashboard.commitments.some(c=>c.pageId===r.pageId&&c.taskId===r.taskId)):true
 const scoped=notices.filter(match).map(a=>({...a,records:a.records.filter(r=>r.kind!=='task'||ids.has(r.id))}))
 const base=summary(tasks,options,{...filters,from:'',to:''},config)
 const snapshot=report(base,filters,{today,observedAt,commitments,meetings:valid.map(({pageId,title,createdAt})=>({pageId,title,createdAt})),alerts:notices})
 // Desktop's criticalAlerts is a global count. Detail and AI evidence remain scoped.
 const reportIds=new Set(snapshot.tasks.map(t=>t.id))
 snapshot.alerts=snapshot.alerts.filter(a=>a.records.length&&a.records.some(r=>r.kind==='task'?reportIds.has(r.id):snapshot.commitments.some(c=>c.pageId===r.pageId&&c.taskId===r.taskId))).map(a=>({...a,records:a.records.filter(r=>r.kind!=='task'||reportIds.has(r.id))}))
 return {dashboard,alerts:scoped,snapshot,repeated}
}
globalThis.ExecutiveDomain={calculate,readBoards,boliviaToday,statusKey,DASHBOARD_STATUS,normalizeDashboardFilters};})();
