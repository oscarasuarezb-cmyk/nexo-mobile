import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const source=read('history.js')
const client=vm.runInNewContext(source+';History431',{crypto,TextEncoder,escapeHtml:x=>x})
test('referencias antiguas se resuelven por identificador en los datos autorizados',()=>{
 const old=vm.runInNewContext(source+';History431',{crypto,allCards:()=>[{id:'t',_boardId:'b'}],state:{reminders:[{id:'r'}]}})
 const rows=old.project([{messages:[{references:[{id:'t'},{id:'r'},{id:'unknown'}]}]}],'phone')
 assert.equal(rows[1].body.references.map(r=>r.kind).join(','),'task,reminder')
 assert.equal(rows[1].body.references[0].pageId,'b')
})
const thread={kind:'thread',id:'a',body:{title:'Demo',createdAt:'2026-12-15T12:00:00Z'}}
const row=(id,createdAt)=>({kind:'message',parent:'a',id,body:{content:id,createdAt,role:'assistant',references:[]}})
test('historial: mensajes fuera de orden, reintentos y acciones remotas de solo lectura',()=>{
 const mirror={local:{},rows:{b:row('b','2026-12-15T14:00:00Z'),a:row('a','2026-12-15T13:00:00Z'),t:thread,
   action:{kind:'action',id:'p',parent:'a',body:{status:'pending',action:'move_task',origin:'desktop',messageId:'b'}}}}
 const conversations=client.merge(client.merge([],mirror,'u'),mirror,'u')
 assert.equal(conversations.length,1)
 const messages=conversations[0].messages
 assert.equal(messages.map(x=>x.id).join(','),'a,b')
 const proposal=messages[1].proposals[0]
 assert.ok(proposal.remote);assert.doesNotMatch(client.proposal(proposal),/data-confirm|<button/)
 assert.equal(client.project(conversations,'phone').filter(x=>x.kind==='action').length,0)
 mirror.rows.action.body.status='executed'
 client.merge(conversations,mirror,'u')
 assert.equal(messages[1].proposals.length,1)
 assert.equal(proposal.status,'executed')
})
test('el contexto usa la referencia autorizada aunque el título de la tarea haya cambiado',()=>{
 const code=stripTypeScriptTypes(read('supabase/functions/nexo-mobile-ai/index.ts'))
 const {historyWindow,moveProposal}=vm.runInNewContext(code.slice(0,code.indexOf('Deno.serve'))+';({historyWindow,moveProposal})',{crypto})
 const history=historyWindow(Array.from({length:24},()=>({role:'assistant',content:'x'.repeat(2500),references:[{kind:'task',id:'t'}]})))
 assert.equal(history.length,8);assert.equal(history[0].content.length,1400)
 const result=moveProposal('Mueve esta tarea a Ventas',[{id:'t',title:'Título corregido'}],[{id:'board',title:'Ventas'}],history)
 assert.equal(result.proposals[0].payload.taskId,'t')
 assert.equal(moveProposal('Mueve esta tarea',[],[],history).proposals.length,0)
})
test('la instalación incluye el módulo, no expone credenciales ni ejecuta herramientas al importar',()=>{
 assert.equal(source,read('dist/history.js'));assert.match(read('sw.js'),/history.js\?v=4321/)
 assert.match(read('index.html'),/id="history-open"/)
 assert.doesNotMatch(source,/service_role|private_key|executeTask|confirmProposal|\.filePath/)
 assert.doesNotMatch(read('index.html'),/id="record-btn"/)
})
