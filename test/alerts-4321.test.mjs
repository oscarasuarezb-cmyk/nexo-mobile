import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import '../executive-domain.js'
const project=runInNewContext(readFileSync(new URL('../executive.js',import.meta.url),'utf8')+';Executive432.alertRows',{ExecutiveDomain})
const stamp='2026-12-17T04:00:00Z'
const cards=['2026-12-16','2026-12-17','2026-12-20','','2026-12-16','2026-12-16'].map((dueDate,i)=>({
 id:'t'+i,title:'Prueba '+i,pageId:'b',columnId:i>3?String(i):'0',dueDate,updatedAt:stamp,createdAt:stamp,priority:i===2?'Urgente':'',area:'Área',responsible:'R',taskType:'Operativa',estimatedHours:1
}))
const data={uid:'u',at:stamp,boards:[{id:'b',title:'B',owner_id:'u',snapshot:{rootPageId:'b',boardColumns:[{id:'0',name:'En curso'},{id:'4',name:'Lista'},{id:'5',name:'Archivada'}],boardCards:cards}}],pages:[{id:'b',title:'B',kind:'board'}]}
test('V43.2.1 overdue, today, future urgent, missing dates, done, archive, Bolivia midnight',()=>{
 const {alerts}=ExecutiveDomain.calculate(data)
 const one=k=>alerts.find(a=>a.key===k)
 assert.equal(one('overdue:t0').importance,'critical')
 assert.match(one('due:t1').description,/hoy/)
 assert.equal(one('due:t2').importance,'critical')
 assert.equal(alerts.filter(a=>a.type==='overdue').length,1)
 assert.equal(alerts.some(a=>a.key==='due:t3'),false)
 assert.ok(alerts.some(a=>a.type==='quality'&&a.records[0].id==='t3'))
 assert.ok(!alerts.some(a=>a.records.some(r=>['t4','t5'].includes(r.id))))
 assert.equal(ExecutiveDomain.calculate({...data,at:'2026-12-17T03:59:59Z'}).alerts.some(a=>a.type==='overdue'),false)
})
test('V43.2.1 preserves decisions, detection date, effective ordering and one alert per reason',()=>{
 const source=ExecutiveDomain.calculate(data).alerts
 const states=source.map((a,i)=>[a.key,{detectedAt:'2026-12-10T15:00:00Z',updatedAt:stamp,ordinal:source.length-i,state:'snoozed',importance:a.importance,condition:JSON.stringify(a.condition)}])
 const rules={states},current=ExecutiveDomain.calculate({...data,rules}).alerts
 const filtered=project(current,rules,{from:'2026-12-10',to:'2026-12-10',states:['snoozed'],importance:['critical'],areas:['Área'],boardIds:['b']})
 assert.equal(filtered.length,3)
 assert.equal(new Set(filtered.map(a=>a.key)).size,3)
 assert.ok(filtered[0].ordinal<filtered[1].ordinal)
 assert.equal(project(current,rules,{from:'2026-12-17'}).length,0)
 assert.equal(project(current,rules,{boardIds:['other']}).length,0)
 assert.equal(project(current,rules,{alertTypes:['capacity'],people:['R']}).length,0)
})
