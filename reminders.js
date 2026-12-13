
(()=> {
'use strict';
const el=id=>document.getElementById(id), dialog=el('reminders-dialog'), form=el('rem-form'), status=el('rem-status');
let editing=null, source='manual', recorder=null, stream=null, busy=false, recording=false, generation=0, polling=false;
const localValue=d=>new Date(new Date(d).getTime()-4*3600000).toISOString().slice(0,16);
const utcValue=s=>new Date(s+'-04:00').toISOString();
const fmt=d=>new Intl.DateTimeFormat('es-BO',{timeZone:'America/La_Paz',dateStyle:'medium',timeStyle:'short'}).format(new Date(d));
const labels={once:'No repetir',daily:'Diaria',weekly:'Semanal',monthly:'Mensual'};
function inferReminderDate(transcript,now=Date.now()){
  const t=transcript.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  const base=new Date(now-4*3600000);
  let date=null;
  const iso=t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if(iso){date=new Date(Date.UTC(+iso[1],+iso[2]-1,+iso[3]));if(date.toISOString().slice(0,10)!==iso[0])return null}
  else if(/\bpasado manana\b/.test(t))date=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),base.getUTCDate()+2));
  else if(/\bmanana\b/.test(t.replace(/(?:de|por|en) la manana/g,'')))date=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),base.getUTCDate()+1));
  else if(/\bhoy\b/.test(t))date=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),base.getUTCDate()));
  else {const days=['domingo','lunes','martes','miercoles','jueves','viernes','sabado'];const day=days.findIndex(d=>new RegExp('\\b'+d+'\\b').test(t));if(day>=0){const delta=(day-base.getUTCDay()+7)%7||7;date=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),base.getUTCDate()+delta))}}
  const relative=t.match(/\ben\s+(\d+)\s+(minutos?|horas?)\b/);
  if(relative)return new Date(now+Number(relative[1])*(relative[2].startsWith('hora')?3600000:60000)-14400000).toISOString().slice(0,16);
  const numbers={una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10,once:11,doce:12,trece:13,catorce:14,quince:15,dieciseis:16,diecisiete:17,dieciocho:18,diecinueve:19,veinte:20};
  const time=t.match(/\ba la(?:s)?\s+(\d{1,2}|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciseis|diecisiete|dieciocho|diecinueve|veinte)(?:(?::(\d{2}))|(?:\s+y\s+(media|cuarto)))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|de la manana|de la tarde|de la noche)?\b/);
  if(!date||!time)return null;
  let h=Number(time[1]);if(!Number.isFinite(h))h=numbers[time[1]];
  const m=time[2]?Number(time[2]):time[3]==='media'?30:time[3]==='cuarto'?15:0;
  const period=time[4]||'';
  if(/tarde|noche|^p/.test(period)&&h<12)h+=12;
  if(/manana|^a/.test(period)&&h===12)h=0;
  if(!period&&h<=12&&!time[2])return null;
  if(h>23||m>59)return null;
  date.setUTCHours(h,m,0,0);
  const result=date.toISOString().slice(0,16);
  return result;
}
function message(s){status.textContent=s}
function reset(r){if(busy||recorder?.state==='recording')return;editing=r?.id||null;source=r?.source||'manual';el('rem-title').value=r?.title||'';el('rem-due').value=r?localValue(r.due_at):localValue(Date.now()+3600000);el('rem-repeat').value=r?.recurrence||'once';form.classList.remove('hidden');message('');el('rem-title').focus()}
async function rows(){return await api('/rest/v1/nexo_reminders?select=*&order=due_at.asc')||[]}
function button(label,fn){const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;b.onclick=()=>run(fn);return b}
function nextDue(r){const d=new Date(r.due_at);const now=Date.now();if(r.recurrence==='daily'||r.recurrence==='weekly'){const step=(r.recurrence==='daily'?1:7)*86400000;return new Date(d.getTime()+Math.max(1,Math.floor((now-d.getTime())/step)+1)*step).toISOString()}const anchor=d.getUTCDate();do{d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1);const max=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(anchor,max))}while(d.getTime()<=now);return d.toISOString()}
async function patch(r,values){const res=await api('/rest/v1/nexo_reminders?id=eq.'+encodeURIComponent(r.id),{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({...values,updated_at:new Date().toISOString()})});if(!res?.length)throw Error('No se encontró el recordatorio. Actualiza la lista.');await render()}
async function render(){const user=state.userId;const data=await rows();if(user!==state.userId||!state.session||!dialog.open)return;const host=el('rem-list');host.replaceChildren();if(!data.length){host.textContent='No tienes recordatorios.';return}for(const r of data.sort((a,b)=>Number(a.status==='completed')-Number(b.status==='completed')||a.due_at.localeCompare(b.due_at))){const box=document.createElement('div');box.className='meeting-task-preview';const title=document.createElement('strong');title.textContent=r.title;const detail=document.createElement('p');detail.className='muted';detail.textContent=fmt(r.due_at)+' · '+labels[r.recurrence]+(r.status==='completed'?' · Completado':Date.parse(r.due_at)<=Date.now()?' · Vencido':'');const actions=document.createElement('div');actions.className='record-actions';if(r.status==='pending'){actions.append(button('Editar',()=>reset(r)),button('Posponer 15 min',()=>patch(r,{due_at:new Date(Math.max(Date.now(),Date.parse(r.due_at))+900000).toISOString()})),button('Completar',()=>patch(r,r.recurrence==='once'?{status:'completed'}:{due_at:nextDue(r)})))}else{actions.append(button('Reabrir',()=>patch(r,{status:'pending'})))}actions.append(button('Eliminar',async()=>{if(!confirm('¿Eliminar este recordatorio?'))return;await api('/rest/v1/nexo_reminders?id=eq.'+encodeURIComponent(r.id),{method:'DELETE'});await render()}));box.append(title,detail,actions);host.append(box)}}
async function run(fn){try{await fn()}catch(e){message(e.message||'Ocurrió un error')}}
el('rem-open').onclick=()=>{closeDrawer();form.classList.add('hidden');el('rem-list').replaceChildren();message('Cargando…');dialog.showModal();run(async()=>{await render();message('')})};
el('rem-new').onclick=()=>{if(!busy&&recorder?.state!=='recording')reset(null)};
el('rem-refresh').onclick=()=>run(render);
el('rem-close').onclick=()=>{if(!busy)dialog.close()};
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
dialog.addEventListener('close',()=>{generation++;if(recorder?.state==='recording')recorder.stop();stream?.getTracks().forEach(t=>t.stop());stream=null;recording=false;el('rem-save').disabled=false;el('rem-stop').disabled=false;el('rem-record').classList.remove('hidden');el('rem-stop').classList.add('hidden');form.reset();el('rem-list').replaceChildren()});
el('rem-title').addEventListener('blur',()=>{if(!editing&&!busy&&!recording){const inferred=inferReminderDate(el('rem-title').value);if(inferred){el('rem-due').value=inferred;message('Fecha y hora detectadas. Confirma antes de guardar.')}}});
form.onsubmit=e=>{e.preventDefault();if(busy||recording){message('Detén la grabación y espera la transcripción antes de guardar.');return}run(async()=>{const title=el('rem-title').value.trim(),due=el('rem-due').value;if(!title||!due)throw Error('Completa el texto y la fecha');const due_at=utcValue(due);if(Date.parse(due_at)+60000<=Date.now())throw Error('La hora ya pasó. Elige una nueva fecha y hora.');busy=true;el('rem-save').disabled=true;try{const payload={title,due_at,recurrence:el('rem-repeat').value,source,updated_at:new Date().toISOString()};if(editing)await patch({id:editing},payload);else{await api('/rest/v1/nexo_reminders',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({...payload,id:crypto.randomUUID()})});await render()}form.classList.add('hidden');message('Recordatorio guardado y sincronizado')}finally{busy=false;el('rem-save').disabled=false}})};
el('rem-record').onclick=()=>run(async()=>{if(busy||recording)return;const gen=generation;busy=true;el('rem-record').disabled=true;try{stream=await navigator.mediaDevices.getUserMedia({audio:true})}finally{busy=false;el('rem-record').disabled=false};if(gen!==generation){stream.getTracks().forEach(t=>t.stop());return}const chunks=[];try{recorder=new MediaRecorder(stream);recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};recorder.onstop=()=>{recording=false;el('rem-stop').disabled=false;stream?.getTracks().forEach(t=>t.stop());stream=null;el('rem-record').classList.remove('hidden');el('rem-stop').classList.add('hidden');if(gen!==generation){el('rem-save').disabled=false;return}run(async()=>{busy=true;el('rem-save').disabled=true;try{message('Transcribiendo audio…');const blob=new Blob(chunks,{type:recorder.mimeType||'audio/webm'}),fd=new FormData();fd.append('audio',blob,blob.type.includes('mp4')?'recordatorio.m4a':'recordatorio.webm');const result=await callNexoAi('transcribe',fd,true);if(gen!==generation)return;const transcript=String(result.text||'').trim();if(!transcript)throw Error('No se detectó voz');el('rem-title').value=transcript;source='voice';const inferred=inferReminderDate(transcript);el('rem-due').value=inferred||'';message(inferred?'Fecha y hora sugeridas. Confirma los datos antes de guardar.':'Audio transcrito. No pude determinar una fecha y hora inequívocas; complétalas antes de guardar.')}finally{busy=false;el('rem-save').disabled=false}})};recorder.onerror=()=>{recording=false;busy=false;stream?.getTracks().forEach(t=>t.stop());stream=null;el('rem-record').classList.remove('hidden');el('rem-stop').classList.add('hidden');el('rem-save').disabled=false;message('Error de grabación. Intenta nuevamente.')};recorder.start();recording=true;el('rem-save').disabled=true;el('rem-record').classList.add('hidden');el('rem-stop').classList.remove('hidden');message('Grabando…')}catch(e){stream.getTracks().forEach(t=>t.stop());throw e}});
el('rem-stop').onclick=()=>{if(recorder?.state==='recording'){message('Finalizando grabación…');el('rem-stop').disabled=true;recorder.stop()}else{recording=false;el('rem-save').disabled=false;el('rem-record').classList.remove('hidden');el('rem-stop').classList.add('hidden');message('Grabación detenida. Puedes completar los datos manualmente.')}};
const seen=new Set();
async function checkDue(){if(polling||!state.session||document.hidden)return;polling=true;const user=state.userId;try{const data=await rows();if(!state.session||user!==state.userId)return;for(const r of data){const key=user+':'+r.id+':'+r.due_at;if(r.status==='pending'&&Date.parse(r.due_at)<=Date.now()&&!seen.has(key)){seen.add(key);toast('🔔 '+r.title)}}}catch{}finally{polling=false}}
setInterval(checkDue,30000);document.addEventListener('visibilitychange',checkDue);

const pushButton=el('rem-push'),pushStatus=el('rem-push-status');
const pushSupported=()=>('serviceWorker' in navigator)&&('PushManager' in window)&&('Notification' in window);
const diagnosticText=(id,value)=>{const node=el(id);if(node)node.textContent=value};
async function loadPushDiagnostic(){
 diagnosticText('push-diag-permission',pushSupported()?Notification.permission:'No compatible');
 diagnosticText('push-diag-connection',navigator.onLine?'En línea':'Sin conexión');
 const reg=await navigator.serviceWorker?.getRegistration();diagnosticText('push-diag-worker',reg?.active?'Activo':reg?'Registrado, esperando activación':'No registrado');
 const sub=await reg?.pushManager?.getSubscription();diagnosticText('push-diag-subscription',sub?'Suscripción local presente':'Sin suscripción');
 diagnosticText('push-diag-sent','Sin datos');diagnosticText('push-diag-received','No verificable todavía');diagnosticText('push-diag-error','Ninguno');
 if(!state.session||!sub)return;
 try{const result=await api('/functions/v1/nexo-push?action=status',{method:'POST',body:JSON.stringify({endpoint:sub.endpoint})});diagnosticText('push-diag-subscription',result.subscribed?'Activa y asociada a tu cuenta':'No registrada en el servidor');diagnosticText('push-diag-worker',result.worker?.last_completed_at?'Activo · última ejecución '+fmt(result.worker.last_completed_at):'Sin ejecución reciente confirmada');diagnosticText('push-diag-sent',result.lastDelivery?.sent_at?fmt(result.lastDelivery.sent_at):'Sin envío confirmado');diagnosticText('push-diag-received',result.lastDelivery?.received_at?fmt(result.lastDelivery.received_at):'Sin recepción confirmada');diagnosticText('push-diag-error',result.lastDelivery?.last_error||result.worker?.last_error||'Ninguno')}catch(e){diagnosticText('push-diag-error',e.message||'No se pudo consultar el servidor')}
}
async function pushState(){
 if(!pushSupported()){pushButton.disabled=true;pushStatus.textContent='Notificaciones no disponibles. En iPhone, instala NEXO en la pantalla de inicio y ábrelo desde su icono.';return}
 if(Notification.permission==='denied'){pushButton.disabled=true;pushStatus.textContent='Permiso bloqueado. Habilítalo en los ajustes del navegador o del celular.';return}
 pushButton.disabled=false;
 const reg=await navigator.serviceWorker.getRegistration();const sub=await reg?.pushManager.getSubscription();
 const owned=!!sub&&Notification.permission==='granted'&&localStorage.getItem('nexo_push_owner')===state.userId;
 const active=owned&&!!(await api('/rest/v1/nexo_push_subscriptions?select=id&endpoint=eq.'+encodeURIComponent(sub.endpoint)+'&limit=1'))?.length;
 el('rem-push-test').disabled=!active;
 if(owned&&!active){pushButton.textContent='Reparar notificaciones';pushStatus.textContent='Registro caducado. Pulsa Reparar notificaciones.';return}
 pushButton.textContent=active?'Desactivar notificaciones':'Activar notificaciones';
 pushStatus.textContent=active?'Notificaciones activadas en este dispositivo.':'Activa las alertas para recibir recordatorios en segundo plano.';
}
window.nexoDisablePush=async()=>{
 const reg=await navigator.serviceWorker?.getRegistration();const sub=await reg?.pushManager?.getSubscription();
 if(sub){try{if(state.session)await api('/rest/v1/nexo_push_subscriptions?endpoint=eq.'+encodeURIComponent(sub.endpoint),{method:'DELETE'})}finally{await sub.unsubscribe();localStorage.removeItem('nexo_push_owner')}}
 else localStorage.removeItem('nexo_push_owner');
};
pushButton.onclick=async()=>{
 pushButton.disabled=true;
 try{
 if(!pushSupported())throw Error('Este dispositivo no admite notificaciones Web Push.');
 if(!state.session)throw Error('Inicia sesión primero.');
 const owner=state.userId;
 const permission=await Notification.requestPermission();if(permission!=='granted')throw Error('No se concedió el permiso de notificaciones.');
 const reg=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('No se pudo iniciar el servicio. Actualiza NEXO.')),10000))]);
 let sub=await reg.pushManager.getSubscription();
 if(sub&&localStorage.getItem('nexo_push_owner')===owner&&(await api('/rest/v1/nexo_push_subscriptions?select=id&endpoint=eq.'+encodeURIComponent(sub.endpoint)+'&limit=1'))?.length){await window.nexoDisablePush();await pushState();return}
 if(sub){await api('/rest/v1/nexo_push_subscriptions?endpoint=eq.'+encodeURIComponent(sub.endpoint),{method:'DELETE'});await sub.unsubscribe();sub=null}
 const key=await api('/functions/v1/nexo-push?action=key');
 const raw=key.publicKey.replace(/-/g,'+').replace(/_/g,'/');const bytes=Uint8Array.from(atob(raw+'='.repeat((4-raw.length%4)%4)),c=>c.charCodeAt(0));
 sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
 const j=sub.toJSON();
 try{
 if(!state.session||state.userId!==owner)throw Error('La sesión cambió.');
 await api('/rest/v1/nexo_push_subscriptions',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({endpoint:j.endpoint,p256dh:j.keys.p256dh,auth_key:j.keys.auth})});
 localStorage.setItem('nexo_push_owner',owner);
 }catch(e){try{await api('/rest/v1/nexo_push_subscriptions?endpoint=eq.'+encodeURIComponent(sub.endpoint),{method:'DELETE'})}catch{}await sub.unsubscribe();localStorage.removeItem('nexo_push_owner');throw e}
 await pushState();await loadPushDiagnostic();if(pushButton.textContent!=='Desactivar notificaciones')throw Error('No se pudo confirmar el registro en el servidor.');toast('Notificaciones activadas');
 }catch(e){pushStatus.textContent=e.message||'No se pudieron activar las notificaciones.';pushButton.disabled=false}
};
el('rem-push-test').onclick=async()=>{const btn=el('rem-push-test');btn.disabled=true;try{const reg=await navigator.serviceWorker.getRegistration();const sub=await reg?.pushManager.getSubscription();if(!sub)throw Error('Activa las notificaciones primero.');const r=await api('/functions/v1/nexo-push?action=test',{method:'POST',body:JSON.stringify({endpoint:sub.endpoint})});if(r.ok){pushStatus.textContent='Prueba aceptada por el proveedor (HTTP '+r.status+'). La recepción debe confirmarse en Android.';return}if(r.reason==='subscription_expired'||r.reason==='not_registered'){await pushState();pushStatus.textContent='Suscripción inválida (HTTP '+(r.status||'—')+'). Pulsa Reparar notificaciones y vuelve a probar.'}else pushStatus.textContent='Prueba fallida: '+r.reason+(r.status?' (HTTP '+r.status+')':'');}catch(e){pushStatus.textContent=e.message}finally{const saved=pushStatus.textContent;await pushState().catch(()=>{btn.disabled=true});await loadPushDiagnostic().catch(()=>{});pushStatus.textContent=saved;}};
el('rem-push-refresh').onclick=()=>void loadPushDiagnostic();
const originalOpen=el('rem-open').onclick;
el('rem-open').onclick=()=>{originalOpen();pushState().then(loadPushDiagnostic).catch(()=>{pushStatus.textContent='No se pudo comprobar el estado de las alertas.'})};
if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.type==='NEXO_REMINDER_OPEN'&&state.session&&!dialog.open)el('rem-open').click()});
if(new URLSearchParams(location.search).get('reminders')==='1'){let tries=0;const timer=setInterval(()=>{if(state.session&&!el('app').classList.contains('hidden')){clearInterval(timer);if(!dialog.open)el('rem-open').click()}else if(++tries>=60)clearInterval(timer)},500)}

})();
