import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const {createAlertSelection,applyAlertBatch}=runInNewContext(readFileSync(new URL('../executive.js',import.meta.url),'utf8')+';Executive432',{ExecutiveDomain:{}})
const rows=Array.from({length:60},(_,i)=>({key:'alert:'+i,state:'pending'}))
test('select all includes all eligible rows, independent of viewport; scope change clears hidden selection',()=>{
 const c=createAlertSelection();c.update('owner/filter',rows);c.all(true);assert.equal(c.count(),60)
 c.toggle('alert:0',false);assert.equal(c.count(),59);assert.equal(c.has('alert:0'),false)
 c.toggle('outside',true);assert.equal(c.count(),59)
 c.update('owner/filter',rows.slice(10));assert.equal(c.count(),50)
 c.update('owner/filter2',rows.slice(10));assert.equal(c.count(),0)
 c.all(true);c.reset();assert.equal(c.count(),0);assert.equal(c.total(),0)
})
test('bulk uses individual service once per persistent key and retains unverified results as failures',async()=>{
 const attempted=[]
 const adapter={can:row=>row.key!=='alert:2',execute:async(row,action)=>{
   attempted.push(row.key);if(row.key==='alert:1')throw Error('network')
   return {key:row.key,action,persisted:row.key!=='alert:3'}
 }}
 const result=await applyAlertBatch([rows[0],rows[0],rows[1],rows[2],rows[3]],'reviewed',adapter)
 assert.deepEqual(attempted,['alert:0','alert:1','alert:3'])
 assert.deepEqual([...result.succeeded],['alert:0']);assert.deepEqual([...result.failed],['alert:1','alert:2','alert:3'])
})
test('an ownership or session change stops subsequent individual operations',async()=>{
 let active=true,calls=0
 const r=await applyAlertBatch(rows.slice(0,4),'dismissed',{can:()=>true,execute:async(row,action)=>{calls++;active=false;return {key:row.key,action,persisted:true}}},()=>active)
 assert.equal(calls,1);assert.equal(r.succeeded.length,0);assert.equal(r.failed.length,4)
})
test('toolbar computes selection across full filtered set; cancel discard does not invoke adapter',async()=>{
 class Element {
   constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.disabled=false;this.checked=false;this.indeterminate=false}
   append(node){this.children.push(node)}
   setAttribute(name,value){this[name]=value}
 }
 let executions=0,confirmations=0
 const adapter={can:()=>true,execute:async(row,action)=>{executions++;return {key:row.key,action,persisted:true}}}
 const fixture=readFileSync(new URL('../executive.js',import.meta.url),'utf8').replace('return {install,reset,draft,assertVersion,diagnostic,alertRows,enableAlertActions,createAlertSelection,applyAlertBatch,start:', 'return {fixture(adapter){uid="u";checked=1;alertAdapter=adapter;return alertToolbar},install,reset,draft,assertVersion,diagnostic,alertRows,enableAlertActions,createAlertSelection,applyAlertBatch,start:')
 const api=runInNewContext(fixture+';Executive432',{ExecutiveDomain:{},document:{createElement:tag=>new Element(tag)},state:{userId:'u',session:{}},navigator:{onLine:true},window:{confirm:()=>{confirmations++;return false}}})
 const host=new Element('div'),mount=api.fixture(adapter)(host,rows)
 const bar=host.children[0],all=bar.children[0].children[0].children[0],counter=bar.children[0].children[1],buttons=bar.children[1].children
 const example=new Element('article');mount(example,rows[20]);const individual=example.children[0].children[0].children[0]
 all.checked=true;all.onchange();assert.equal(counter.textContent,'60 de 60 seleccionadas');assert.equal(individual.checked,true)
 individual.checked=false;individual.onchange();assert.equal(counter.textContent,'59 de 60 seleccionadas');assert.equal(all.indeterminate,true)
 buttons[2].onclick();await new Promise(resolve=>setImmediate(resolve));assert.equal(confirmations,1);assert.equal(executions,0);assert.equal(counter.textContent,'59 de 60 seleccionadas')
 buttons[3].onclick();assert.equal(counter.textContent,'0 de 60 seleccionadas');assert.equal(buttons[0].disabled,true)
})
