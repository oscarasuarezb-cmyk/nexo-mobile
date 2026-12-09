import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');

test('la navegación móvil expone sólo los cinco accesos solicitados',async()=>{
  const html=await read('dist/index.html');
  const nav=html.match(/<nav id="bottom-nav"[\s\S]*?<\/nav>/)?.[0]||'';
  for(const view of ['home','ai','boards','reminders','more'])assert.match(nav,new RegExp(`data-view="${view}"`));
  assert.equal((nav.match(/data-view=/g)||[]).length,5);
});
test('la PWA y los recursos se versionan como 0.43',async()=>{
  const [html,sw,pkg]=await Promise.all([read('dist/index.html'),read('dist/sw.js'),read('package.json')]);
  assert.match(html,/app\.js\?v=43/);assert.match(sw,/nexo-mobile-v43/);assert.equal(JSON.parse(pkg).version,'0.43.0');
});
test('el cliente no contiene claves privadas',async()=>{
  const client=(await read('dist/app.js'))+(await read('dist/sw.js'))+(await read('dist/index.html'));
  assert.doesNotMatch(client,/sk-(?:proj-)?[A-Za-z0-9_-]{20,}/);
  assert.doesNotMatch(client,/service_role/i);
  assert.match(client,/nexo-mobile-ai/);
});
test('las acciones son asistidas, idempotentes y usan concurrencia',async()=>{
  const app=await read('dist/app.js');
  assert.match(app,/data-confirm/);assert.match(app,/nexo_action_/);assert.match(app,/version=eq\./);
  assert.match(app,/nexo_mobile_move_task/);assert.match(app,/El tablero cambió/);
});
test('voz libera el micrófono y permite cancelación de consultas',async()=>{
  const app=await read('dist/app.js');
  assert.match(app,/getTracks\(\)\.forEach\(track=>track\.stop\(\)\)/);
  assert.match(app,/AbortController/);assert.match(app,/aiController\?\.abort/);
});
test('RLS aísla conversaciones y recibos por auth.uid',async()=>{
  const sql=await read('supabase/migrations/20261209010000_nexo_mobile_ai.sql');
  assert.match(sql,/enable row level security/g);assert.match(sql,/auth\.uid\(\)\)=user_id/g);
  assert.match(sql,/nexo_mobile_move_task/);assert.match(sql,/nexo_can_edit_board/);
});
test('el servicio autentica el JWT y obtiene datos autorizados en servidor',async()=>{
  const fn=await read('supabase/functions/nexo-mobile-ai/index.ts');
  assert.match(fn,/auth\/v1\/user/);assert.match(fn,/nexo_board_members\.user_id=eq/);
  assert.match(fn,/OPENAI_API_KEY/);assert.doesNotMatch(fn,/sk-(?:proj-)?[A-Za-z0-9_-]{20,}/);
  assert.match(fn,/exactAnswer/);assert.match(fn,/taskCount/);
});
