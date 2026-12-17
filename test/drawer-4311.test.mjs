import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'
const js=readFileSync(new URL('../history.js',import.meta.url),'utf8')
const {drawerGroups}=vm.runInNewContext(js+'; History431',{crypto})
const groups=['b','a'].map((id,i)=>({id,body:{position:1-i,name:'Mismo título'}}))
const meetings=['m1','m2','m3','m4'].map((id,i)=>({id,body:{createdAt:new Date(i*1000).toISOString()}}))
test('panel agrupa por ID, mantiene el orden y separa pendientes de reuniones sin grupo',()=>{
 const links={m1:{groupId:'b',manual:true},m2:{groupId:'a'},m3:{groupId:''}}
 const draw=()=>drawerGroups(groups,meetings,id=>links[id])
 const {sections,pending}=draw()
 assert.equal(sections.map(x=>x.id).join(','),'a,b,')
 assert.equal(sections.map(x=>x.items[0].id).join(','),'m2,m1,m3')
 assert.equal(sections[2].name,'Sin grupo')
 assert.equal(pending[0].id,'m4')
 links.m2={groupId:'b',manual:true}
 const after=draw().sections
 assert.equal(after[0].items.length,0)
 assert.equal(after[1].items.map(x=>x.id).join(','),'m2,m1')
 assert.equal(links.m1.manual,true)
})
test('no genera grupos para asignaciones aún no recibidas y no mezcla cuentas',()=>{
 const model=drawerGroups([],meetings,()=>({groupId:'not-loaded'}))
 assert.equal(model.sections.length,0)
 assert.equal(model.pending.length,meetings.length)
 assert.equal(drawerGroups([],[],()=>null).sections.length,0)
})
