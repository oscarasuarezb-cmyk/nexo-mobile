import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const source=readFileSync(new URL('../executive.js',import.meta.url),'utf8')
function harness(){
 const scroller={scrollTop:0}
 let rows=[]
 const host={querySelectorAll(selector){assert.equal(selector,'[data-alert-key]');return rows}}
 function setRows(ids){rows=ids.map((id,index)=>{
   const details={open:false}
   return {dataset:{alertKey:id},getBoundingClientRect(){const top=200+index*120-scroller.scrollTop;return {top,bottom:top+110}},querySelector(sel){return sel==='details[open]'?(details.open?details:null):details}}
 })}
 const document={scrollingElement:scroller,querySelector:()=>({getBoundingClientRect:()=>({bottom:58})})}
 const helpers=runInNewContext(source.replace('return {install,reset,draft,assertVersion,diagnostic,alertRows,enableAlertActions,createAlertSelection,applyAlertBatch,start:', 'return {captureAlertPosition,restoreAlertPosition,install,reset,draft,assertVersion,diagnostic,alertRows,enableAlertActions,createAlertSelection,applyAlertBatch,start:')+';Executive432',{ExecutiveDomain:{},document,window:{innerHeight:700}})
 return {scroller,host,setRows,capture:moved=>helpers.captureAlertPosition(host,moved),restore:s=>helpers.restoreAlertPosition(host,s),rows:()=>rows}
}
test('restores by key when alert moves, not by index or raw scrollTop',()=>{
 const h=harness();h.setRows(['a','b','c','d','e','f']);h.scroller.scrollTop=360
 const before=h.capture();assert.equal(before.keys[0],'b')
 h.setRows(['f','a','b','c','d','e']);h.scroller.scrollTop=0
 h.restore(before);assert.equal(h.scroller.scrollTop,480)
 assert.equal(h.rows()[2].getBoundingClientRect().top,before.offset)
})
test('uses the next old alert when the anchor is removed',()=>{
 const h=harness();h.setRows(['a','b','c','d','e','f']);h.scroller.scrollTop=360
 const before=h.capture();h.setRows(['a','c','d','e','f']);h.scroller.scrollTop=0
 h.restore(before);assert.equal(h.scroller.scrollTop,360)
 assert.equal(h.rows()[1].getBoundingClientRect().top,before.offset)
})
test('restores associated-record expansion and falls back when every key disappears',()=>{
 const h=harness();h.setRows(['a','b','c','d','e']);h.scroller.scrollTop=360
 h.rows()[2].querySelector('details').open=true
 const before=h.capture();h.setRows(['a','b','c','d','e']);h.restore(before)
 assert.equal(h.rows()[2].querySelector('details').open,true)
 h.setRows(['other']);h.scroller.scrollTop=0;h.restore(before)
 assert.equal(h.scroller.scrollTop,360)
})
test('skip the reviewed row when its new timestamp moves it to the top',()=>{
 const h=harness();h.setRows(['a','b','c','d','e','f']);h.scroller.scrollTop=360
 const before=h.capture(new Set(['b']))
 h.setRows(['b','a','c','d','e','f']);h.scroller.scrollTop=0
 h.restore(before);assert.equal(h.rows()[2].getBoundingClientRect().top,before.offset)
})
test('a full batch keeps scrollTop instead of seeking an off-screen failure',()=>{
 const h=harness(),rows=Array.from({length:30},(_,i)=>String(i))
 h.setRows(rows);h.scroller.scrollTop=1400
 const before=h.capture(new Set(rows.slice(0,-1)))
 h.setRows(rows.reverse());h.scroller.scrollTop=0;h.restore(before)
 assert.equal(h.scroller.scrollTop,1400)
})
