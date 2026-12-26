import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import {runInNewContext} from 'node:vm'
import '../executive-domain.js'
import '../alert-decisions.js'
import '../report-files.js'
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8').replaceAll('\r\n','\n')
function fixture(){
const uid='demo',pages=[{id:'b',kind:'board',title:'Operaciones'},{id:'c',kind:'board',title:'Plan semanal',parentId:'b'}]
const boards=pages.map(p=>({id:p.id,version:2,title:p.title,myRole:'owner',owner_id:uid,nexo_board_members:[{user_id:uid,role:'owner'}],snapshot:{rootPageId:p.id,pages:[p],boardColumns:['En curso','Sin empezar','Lista','Archivada'].map((name,i)=>({id:p.id+i,pageId:p.id,name})),boardCards:[]}}))
const names=['Revisar planificación de entregas','Coordinar próximos despachos','Actualizar inventario','Preparar evaluación técnica','Revisar el presupuesto','Cerrar documentación']
for(let i=0;i<6;i++){
 const b=boards[i%2],id=b.id
 b.snapshot.boardCards.push({id:'t'+i,title:names[i],pageId:id,area:i%2?'Compras':'Logística',responsible:i%2?'María':'Raúl',columnId:id+[0,1,2,0,2,1][i],taskType:'Operativa',priority:['Urgente','Alta','Media','Baja','Media',''][i],estimatedHours:2,createdAt:'2026-12-01T15:00:00Z',updatedAt:'2026-12-15T12:00:00Z',dueDate:i<2?'2026-12-10':i===5?'':'2026-12-20',details:'Detalle interno',extra:'intacto'})
}
return {uid,pages,boards}
}
test('V43.2 identical domain in PWA, mirror and server, no privileged keys',()=>{
 for(const f of ['executive-domain.js','executive.js','report-files.js','alert-decisions.js']){
   assert.equal(read(f),read('dist/'+f))
   assert.ok(read('sw.js').includes(f+'?v=4322'))
   assert.doesNotMatch(read(f),/service_role|OPENAI_API_KEY|sk-proj-|console\./)
 }
 assert.equal(read('executive-domain.js'),read('supabase/functions/_shared/executive-domain.js'))
})
test('V43.2 La Paz midnight, real IDs, no descendant duplication, empty, undated and undefined priorities',()=>{
 const f=fixture()
 f.boards[0].snapshot.boardCards.push(...f.boards[1].snapshot.boardCards)
 const calc=(filters={},at='2026-12-11T04:00:00Z')=>ExecutiveDomain.calculate({...f,filters,at})
 assert.equal(calc({},'2026-12-11T03:59:59Z').dashboard.kpis.overdue,0)
 assert.equal(calc().dashboard.kpis.overdue,2)
 assert.equal(calc({boardIds:['b','c']}).dashboard.kpis.total,6)
 assert.equal(calc({boardIds:['b']}).dashboard.kpis.total,3)
 assert.equal(calc({areas:['inexistente']}).snapshot.indicators.completionRate,null)
 assert.equal(calc({priorities:['Sin definir']}).dashboard.kpis.overdue,0)
 assert.equal(calc({priorities:['Sin definir']}).dashboard.kpis.total,1)
 assert.equal(calc({statuses:['done']}).dashboard.kpis.completed,2)
 const view=calc({areas:['Logística'],people:['Raúl'],priorities:['Urgente']})
 assert.equal(view.dashboard.kpis.total,1)
 assert.equal(view.dashboard.kpis.overdue,view.dashboard.tasks.filter(t=>t.isOverdue).length)
 assert.equal(view.alerts[0].importance,'critical')
 assert.ok(view.alerts.flatMap(a=>a.records).every(r=>r.id==='t0'))
 f.pages[0].archived=true;assert.equal(calc().dashboard.kpis.total,0)
})
test('V43.2 server session, filtered context, no transcripts, invalid proposals, manual generation, retry and failure',async()=>{
 const f=fixture(),saved=new Map(),claims=new Set(),contexts=[]
 f.boards[0].snapshot.boardCards[0].dueDate='2000-01-01'
 let handle,fail=false,profile=[],receipts=[]
 const fetch=async(url,opts)=>{
   const body=opts.body&&JSON.parse(opts.body),reply=Response.json.bind(Response)
   if(url.includes('/auth/'))return reply({id:f.uid})
   if(url.includes('rpc/nexo_report_put')){
    if(body.record_kind==='request'){if(claims.has(body.record_id))return reply(false);claims.add(body.record_id)}
    else saved.set(body.record_id,body.payload)
    return reply(true)
   }
   if(url.includes('kind=eq.report'))return reply([...saved].filter(([id])=>url.endsWith(id)).map(([,body])=>({body})))
   if(url.includes('kind=eq.rules'))return reply(profile)
   if(url.includes('kind=eq.alert'))return reply(receipts)
   if(url.includes('nexo_shared_boards'))return reply(f.boards)
   if(url.includes('nexo_workspaces'))return reply([{pages:f.pages}])
   if(url.includes('nexo_history'))return reply([{kind:'meeting',id:'m',body:{createdAt:'2026-12-08',transcript:'NO DISCLOSE',tasks:[{id:'a',title:'Revisar plazo',responsible:'Raúl',area:'Logística'}]}}])
   if(url.includes('api.openai.com')){
    contexts.push(JSON.parse(body.input[1].content))
    if(fail)return reply({}, {status:503})
    const proposal={taskId:'t0',field:'priority',value:'Media',reason:'Revisar'}
    const data={analysis:'Hechos de prueba',actions:[{...proposal,field:'delete'},{...proposal,taskId:'t1'},proposal,proposal]}
    return reply({output:[{content:[{type:'output_text',text:JSON.stringify(data)}]}]})
   }
   throw Error('unexpected request')
 }
 runInNewContext(stripTypeScriptTypes(read('supabase/functions/nexo-executive/index.ts').replace(/^import .*\n/gm,'').replace(/^export /gm,'')),{
  Deno:{serve:fn=>handle=fn,env:{get:()=> 'https://example.test'}},fetch,Response,AbortSignal,crypto,ExecutiveDomain,NexoAlertDecisions
 })
 const id=crypto.randomUUID()
 const post=(id,withToken=true)=>handle(new Request('https://example.test',{method:'POST',headers:withToken?{authorization:'Bearer fixture'}:{},body:JSON.stringify({id,filters:{areas:['Logística']}})}))
 assert.equal((await post(id,false)).status,401)
 assert.equal((await post('invalid')).status,400)
 assert.equal(contexts.length,0)
 const result=await post(id);assert.equal(result.status,200)
 const body=await result.json()
 assert.equal(body.actions.length,1)
 assert.equal(contexts[0].indicators.total,3)
 assert.equal(contexts[0].commitments.length,1)
 assert.doesNotMatch(JSON.stringify(contexts),/Detalle interno|NO DISCLOSE|María/)
 assert.equal((await (await post(id)).json()).id,id)
 assert.equal(contexts.length,1)
 const current=ExecutiveDomain.calculate(f).alerts.find(a=>a.key==='overdue:t0')
 const baseDecisionId=crypto.randomUUID()
 profile=[{body:{states:[[current.key,{state:'pending',importance:current.importance,condition:JSON.stringify(current.condition),decisionId:baseDecisionId}]]}}]
 receipts=[{id:'b'.repeat(64),kind:'alert',rev:3,body:{key:current.key,baseDecisionId,decisionId:crypto.randomUUID(),
   updatedAt:new Date().toISOString(),snoozedUntil:'',state:'dismissed'}}]
 f.boards[0].nexo_board_members[0].role='viewer'
 assert.equal((await (await post(crypto.randomUUID())).json()).actions.length,0)
 assert.equal(contexts[1].criticalAlertsGlobal,contexts[0].criticalAlertsGlobal-1)
 fail=true;const other=crypto.randomUUID()
 assert.equal((await post(other)).status,502)
 assert.equal((await post(other)).status,409)
 assert.equal(contexts.length,3)
})
test('V43.2 exports saved snapshot with escaped data and Spanish accents',async()=>{
 const {snapshot}=ExecutiveDomain.calculate(fixture())
 const r={snapshot,id:'abc',createdAt:snapshot.generatedAt,name:'Reunión',analysis:'Niñez <script> & más',indicators:snapshot.indicators,actions:[]}
 const doc=await ReportFiles.make(r,{},'doc').text()
 assert.match(doc,/Niñez &lt;script&gt; &amp; más/)
 assert.match(await ReportFiles.make(r,{},'pdf').text(),/^%PDF/)
 assert.match(await ReportFiles.make(r,{},'xlsx').text(),/^PK/)
})
