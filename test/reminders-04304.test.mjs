import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8').replace(/\r\n/g,'\n');
const id='43040000-0000-4000-8000-000000000001',token='43040000-0000-4000-8000-000000000002';
const scope='https://example.org/nexo-mobile/';
function client(){
  const html=read('index.html'),nodes={},sent=[],opened=[],events={};
  const getElementById=key=>{
    assert.ok(html.includes('id="'+key+'"'),key);
    return nodes[key]??={addEventListener(k,f){this[k]=f},classList:{contains:()=>false}};
  };
  const context={document:{getElementById},window:{addEventListener(){}},navigator:{serviceWorker:{addEventListener(k,f){events[k]=f}}},
    URL,URLSearchParams,location:new URL(scope+'?reminders='+id),history:{replaceState(){}},state:{session:{},userId:'owner'},
    crypto,api:async(path,o)=>{if(o?.body){sent.push(JSON.parse(o.body));return [sent.at(-1)]}return [{id}]},
    openReminder:r=>opened.push(r.id),setMobileView:()=>{},loadReminders:async()=>{},toast:assert.fail};
  vm.runInNewContext(read('reminders.js'),context);
  return {api:context.window.nexoReminders,nodes,sent,opened,events};
}
test('paridad de la PWA publicada y dist',()=>{
  for(const p of ['app.js','sw.js','index.html','reminders.js','manifest.webmanifest'])assert.equal(read(p).trim(),read('dist/'+p).trim(),p);
});
test('hora Bolivia, intervalos relativos y cambio de día sin truncar segundos',()=>{
 const code=read('reminders.js');
 const infer=vm.runInNewContext(code.slice(code.indexOf('const localValue'),code.indexOf('function message'))+';inferReminderDate');
 const now=Date.parse('2026-12-16T18:12:45Z'),{api}=client();
 for(const [phrase,time] of [['en dos minutos','16T18:14:45'],['en cinco minutos','16T18:17:45'],['hoy a las 16:00','16T20:00:00'],['mañana a las 09:00','17T13:00:00']]){
   assert.equal(api.iso(infer('Recuérdame '+phrase,now)),'2026-12-'+time+'.000Z');
 }
 assert.equal(infer('en 2 minutos',Date.parse('2026-12-17T03:59:15Z')),'2026-12-17T00:01:15');
});
test('alta verificada y apertura del detalle tras cargar la sesión',async()=>{
 const {api,sent,opened}=client();
 await api.create({id,title:'test',due_at:'2026-12-16T16:00'});
 assert.equal(sent[0].due_at,'2026-12-16T20:00:00.000Z');
 assert.equal(sent[0].user_id,'owner');
 assert.equal(sent[0].status,'pending');
 api.ready();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(opened,[id]);
});
test('el botón a dos minutos guarda un recordatorio normal sin programar temporizadores',async()=>{
  const {nodes,sent}=client(),btn=nodes['rem-push-schedule'],before=Date.now();
  await btn.onclick({currentTarget:btn});
  const [r]=sent;
  assert.equal(r.source,'manual');assert.equal(r.recurrence,'once');
  assert.ok(Date.parse(r.due_at)>=before+120000&&Date.parse(r.due_at)<=Date.now()+120000);
  assert.equal(btn.disabled,false);
});
function worker({fail=false,existing=false}={}){
 const listeners={},log=[];
 const self={addEventListener:(name,fn)=>listeners[name]=fn,registration:{scope,showNotification:async(t,o)=>{
   log.push(o);if(fail)throw Error('display error');
 }},clients:{openWindow:async url=>log.push(url),matchAll:async()=>existing?[{url:scope,focus:async()=>log.push('focus'),postMessage:m=>log.push(m.id)}]:[]}};
 vm.runInNewContext(read('sw.js'),{self,URL,fetch:async(url,options)=>log.push(JSON.parse(options.body).event)});
 const run=name=>new Promise((resolve,reject)=>listeners[name]({waitUntil:p=>p.then(resolve,reject),
   data:{json:()=>({tag:'occurrence',receiptToken:token,reminderId:id,title:'PRIVATE'})},
   notification:{close(){},data:{receiptToken:token,reminderId:id}}}));
 return {log,run};
}
test('push sin ventanas, contenido privado y acuse posterior a showNotification',async()=>{
 const {log,run}=worker();
 await run('push');assert.equal(log[0].data.reminderId,id);assert.doesNotMatch(JSON.stringify(log[0]),/PRIVATE/);assert.equal(log[1],'shown');
 await run('notificationclick');assert.ok(log.includes(scope+'?reminders='+id));assert.ok(log.includes('opened'));
});
test('fallo de presentación queda separado de una visualización',async()=>{
 const {log,run}=worker({fail:true});await assert.rejects(run('push'));assert.equal(log[1],'failed');
});
test('el toque recupera una única ventana',async()=>{
 const {log,run}=worker({existing:true});await run('notificationclick');
 assert.deepEqual(log.filter(x=>x!=='opened'),['focus',id]);
});
test('prueba inmediata y programador usan el mismo envío con prioridad alta y TTL idéntico',async()=>{
 const sent=[];
 const source=read('supabase/functions/nexo-push/index.ts');
 const code=source.slice(source.indexOf('function allowed'),source.indexOf('async function receipt'));
 const send=vm.runInNewContext(stripTypeScriptTypes(code)+';send',{URL,Deno:{env:{get:()=>scope}},webpush:{
   sendNotification:async (device,data,options)=>{sent.push({device,data:JSON.parse(data),options});return {statusCode:201}}
 }});
 const device={endpoint:'https://fcm.googleapis.com/fcm/send/test',p256dh:'test',auth_key:'test'};
 assert.equal((await send(device,{})).ok,true);
 assert.equal((await send(device,{},{reminder_id:id,due_at:'2026-12-16',receipt_token:token})).status,201);
 assert.deepEqual(sent[0].device,sent[1].device);
 assert.deepEqual(sent[0].options,sent[1].options);
 assert.equal(sent[0].options.urgency,'high');assert.equal(sent[1].data.reminderId,id);
 assert.equal((await send({...device,endpoint:'https://example.org'},{})).ok,false);
 assert.equal(sent.length,2);
});
