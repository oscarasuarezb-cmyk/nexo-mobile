import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import '../alert-decisions.js'
import '../executive-domain.js'
const {can,merge,valid,adapter}=NexoAlertDecisions
const stamp='2026-12-20T12:00:00.000Z',owner=crypto.randomUUID(),base=crypto.randomUUID()
const row={key:'overdue:x',decisionId:base,state:'pending'}
function receipt(id=crypto.randomUUID(),state='reviewed'){
 return {id:'a'.repeat(64),kind:'alert',rev:3,body:{key:row.key,state,decisionId:id,baseDecisionId:base,
  updatedAt:stamp,snoozedUntil:state==='snoozed'?'2026-12-21T12:00:00.000Z':''}}
}
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n')
test('PWA, Edge and dist share the receipt merge code',()=>{
 assert.equal(read('alert-decisions.js'),read('supabase/functions/_shared/alert-decisions.js'))
 assert.equal(read('alert-decisions.js'),read('dist/alert-decisions.js'))
 assert.ok(read('index.html').includes('alert-decisions.js?v=4322'))
})
test('only eligible and current rows with a Desktop decision ID can be changed',()=>{
 assert.ok(can(row,'reviewed'));assert.ok(!can({...row,state:'reviewed'},'reviewed'))
 assert.ok(can({...row,state:'snoozed'},'snoozed'));assert.ok(!can({...row,state:'dismissed'},'dismissed'))
 assert.ok(!can({...row,state:'resolved'},'reviewed'));assert.ok(!can({...row,decisionId:null},'reviewed'))
 assert.ok(!can(row,'delete'))
 const {alertRows}=runInNewContext(read('executive.js')+';Executive432',{ExecutiveDomain})
 const current={...row,importance:'critical',condition:{daysLate:4},records:[]}
 const meta={...row,importance:'critical',condition:JSON.stringify(current.condition)}
 const visible=alert=>alertRows([alert],{states:[[row.key,meta]]})[0]
 assert.ok(can(visible(current),'reviewed'))
 assert.ok(!can(visible({...current,condition:{daysLate:5}}),'reviewed'))
 assert.ok(!can(visible({...current,importance:'preventive'}),'reviewed'))
})
test('merge never replaces Desktop rules or older receipts over new decisions, including summaries',()=>{
 const profile={settings:{x:1},states:[[row.key,row]],summaries:[{...row,description:'Resumen'}]}
 const active=receipt(),stale=receipt()
 const merged=merge(profile,[active,{...stale,rev:1}])
 assert.equal(merged.states[0][1].decisionId,active.body.decisionId)
 assert.equal(merged.summaries[0].state,'reviewed')
 assert.equal(merged.summaries[0].description,'Resumen')
 assert.equal(profile.states[0][1].state,'pending')
 const next={states:[[row.key,{...row,decisionId:crypto.randomUUID(),state:'dismissed'}]]}
 assert.equal(merge(next,[active]).states[0][1].state,'dismissed')
 const bad=receipt(undefined,'snoozed');bad.body.snoozedUntil=stamp
 assert.equal(valid(bad),false);assert.throws(()=>merge(profile,[bad]))
})
test('lost response recovered from server by exact operation ID, with no second write',async()=>{
 const sent=[],accepted=[]
 const api=async(path,opts)=>{
   if(opts){sent.push(JSON.parse(opts.body));throw Error('network')}
   assert.ok(path.endsWith(sent[0].decision_id))
   return [receipt(sent[0].decision_id,'snoozed')]
 }
 const ack=await adapter(owner,()=>true,api,x=>accepted.push(x)).execute(row,'snoozed')
 assert.equal(ack.persisted,true);assert.equal(sent.length,1);assert.equal(sent[0].expected_owner,owner)
 assert.equal(sent[0].expected_decision_id,base)
 assert.equal(accepted[0].body.snoozedUntil,'2026-12-21T12:00:00.000Z')
})
test('unconfirmed writes keep the same operation ID on retry, reject generic success, wrong key and changed session',async()=>{
 const sent=[],accepted=[]
 let active=true
 const api=async(path,opts)=>{
   if(!opts)return [receipt()]
   sent.push(JSON.parse(opts.body))
   const ack=receipt(sent.at(-1).decision_id)
   if(sent.length===1)return true
   if(sent.length===2)ack.body.key='another'
   if(sent.length===4)active=false
   return ack
 }
 const service=adapter(owner,()=>active,api,x=>accepted.push(x))
 await assert.rejects(service.execute(row,'reviewed'),/no confirmó/)
 await assert.rejects(service.execute(row,'reviewed'),/no confirmó/)
 await service.execute(row,'reviewed')
 assert.equal(new Set(sent.map(x=>x.decision_id)).size,1)
 await assert.rejects(service.execute(row,'reviewed'),/Sesión/)
 assert.equal(accepted.length,1)
})
test('reports count the pending critical alerts remaining after a confirmed receipt, without altering tasks',()=>{
 const card={id:'x',pageId:'b',title:'Plan',columnId:'p',priority:'Alta',dueDate:'2026-12-17',createdAt:stamp,updatedAt:stamp}
 const f={uid:owner,pages:[{id:'b',title:'Plan',kind:'board'}],boards:[{id:'b',owner_id:owner,snapshot:{rootPageId:'b',boardCards:[card],boardColumns:[{id:'p',name:'En curso'}]}}],at:stamp}
 const original=ExecutiveDomain.calculate(f),alert=original.alerts.find(a=>a.key===row.key)
 const rules={states:[[row.key,{...row,condition:JSON.stringify(alert.condition),importance:alert.importance}]]}
 const after=ExecutiveDomain.calculate({...f,rules:merge(rules,[receipt()])})
 assert.equal(after.snapshot.indicators.criticalAlerts,original.snapshot.indicators.criticalAlerts-1)
 assert.deepEqual(after.dashboard.tasks,original.dashboard.tasks)
})
