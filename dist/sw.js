const CACHE='nexo-mobile-v4322';
const SHELL=['./','index.html','styles.css?v=4322','history.js?v=4322','executive-domain.js?v=4322','report-files.js?v=4322','alert-decisions.js?v=4322','executive.js?v=4322','app.js?v=4322','reminders.js?v=4322','manifest.webmanifest?v=4322','icon.svg','icon-192.png','icon-512.png','favicon-48.png','favicon-96.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL.map(url=>new Request(url,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('nexo-mobile-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;e.respondWith((async()=>{const cache=await caches.open(CACHE);try{const r=await fetch(e.request,{cache:'no-cache'});if(r.ok)await cache.put(e.request,r.clone());return r}catch(error){const cached=await cache.match(e.request);if(cached)return cached;if(e.request.mode==='navigate'){const shell=await cache.match('index.html');if(shell)return shell}return new Response('Sin conexión',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})}})())});

const receiptUrl='https://ejixleqymofmjkhitkfq.supabase.co/functions/v1/nexo-push?action=receipt';
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
async function acknowledge(token,event){
  if(!uuid(token))return;
  try{
    await fetch(receiptUrl,{method:'POST',credentials:'omit',headers:{'Content-Type':'text/plain'},
      body:JSON.stringify({token,event})});
  }catch{/* Offline receipts remain unconfirmed. */}
}
self.addEventListener('push',event=>{
  let payload;
  try{payload=event.data?.json()}catch{}
  const {tag,reminderId,receiptToken}=payload||{};
  event.waitUntil((async()=>{
    try{
      await self.registration.showNotification('NEXO · Recordatorio',{
        body:tag==='nexo-test'?'Notificación de prueba recibida correctamente.':'Tienes un recordatorio pendiente. Abre NEXO para revisarlo.',
        icon:'icon-192.png',badge:'icon-192.png',tag:typeof tag==='string'?tag:'nexo-reminder',
        renotify:false,data:{reminderId:uuid(reminderId)?reminderId:null,receiptToken}
      });
    }catch(error){
      await acknowledge(receiptToken,'failed');
      throw error;
    }
    await acknowledge(receiptToken,'shown');
  })());
});
async function openReminderWindow(reminderId){
  const target=new URL('./',self.registration.scope);
  const id=uuid(reminderId)?reminderId:'1';
  target.searchParams.set('reminders',id);
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const existing=windows.find(client=>client.url.startsWith(self.registration.scope));
  if(existing){
    try{
      await existing.focus();
      existing.postMessage({type:'NEXO_REMINDER_OPEN',id});
      return;
    }catch{/* The window may have closed while focusing. */}
  }
  await self.clients.openWindow(target.href);
}
self.addEventListener('notificationclick',event=>{
  const {reminderId,receiptToken}=event.notification.data||{};
  event.notification.close();
  event.waitUntil(Promise.all([openReminderWindow(reminderId),acknowledge(receiptToken,'opened')]));
});
