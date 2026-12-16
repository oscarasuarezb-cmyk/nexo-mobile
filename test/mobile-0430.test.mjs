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
test('la PWA y los recursos se versionan como 0.43.0.4',async()=>{
  const [html,sw,pkg]=await Promise.all([read('dist/index.html'),read('dist/sw.js'),read('package.json')]);
  assert.match(html,/app\.js\?v=4304/);assert.match(sw,/nexo-mobile-v4304/);assert.equal(JSON.parse(pkg).version,'0.43.0-4');
});

test('filtra tarjetas y columnas por el identificador persistente del tablero',async()=>{
  const app=await read('dist/app.js');
  assert.match(app,/function pageCards\(snapshot,pageId=boardPageId\(snapshot\)\)/);
  assert.match(app,/function getCards\(\)\{return pageCards\(state\.board\?\.snapshot\)\}/);
  assert.match(app,/pageColumns\(state\.board\?\.snapshot\)\.find/);
  assert.doesNotMatch(app,/function getCards\(\)\{return state\.board\?\.snapshot\?\.boardCards/);
});

test('creación manual, voz e IA comparten persistencia verificada',async()=>{
  const [app,html]=await Promise.all([read('dist/app.js'),read('dist/index.html')]);
  assert.match(html,/id="manual-task-btn"/);assert.match(html,/id="task-board"/);
  assert.match(app,/async function persistTask/);assert.match(app,/await mirrorBoardsToWorkspace\(\)/);
  assert.match(app,/saveVoiceTask\(\)[\s\S]*?persistTask/);assert.match(app,/executeTaskProposal\(proposal\)[\s\S]*?persistTask/);
  assert.match(app,/No se pudo verificar la tarea guardada/);
});

test('diagnóstico y consultas frescas evitan estados engañosos',async()=>{
  const [app,html,fn]=await Promise.all([read('dist/app.js'),read('dist/index.html'),read('supabase/functions/nexo-mobile-ai/index.ts')]);
  assert.match(html,/id="sync-health"/);assert.match(app,/nexo_sync_last_success/);
  assert.match(fn,/cache:'no-store'/);assert.match(fn,/'Cache-Control':'no-cache'/);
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
test('la IA propone movimientos editables y reutiliza la RPC manual con verificación',async()=>{
  const [app,fn]=await Promise.all([read('dist/app.js'),read('supabase/functions/nexo-mobile-ai/index.ts')]);
  assert.match(fn,/move_task/);assert.match(fn,/moveProposal/);assert.match(fn,/safeProposals/);
  assert.match(app,/ai-move-proposal/);assert.match(app,/destinationBoardId/);
  assert.match(app,/async function executeTaskMove/);assert.match(app,/nexo_mobile_move_task/);
  assert.match(app,/locations\.length!==1/);assert.match(app,/nexo_mobile_ai_action_receipts/);
});
test('Push se programa en servidor, confirma recepción y expone diagnóstico sin secretos',async()=>{
  const [html,reminders,sw,push,sql]=await Promise.all([read('dist/index.html'),read('dist/reminders.js'),read('dist/sw.js'),read('supabase/functions/nexo-push/index.ts'),read('supabase/migrations/20261212010000_nexo_mobile_04302_stability.sql')]);
  assert.match(html,/Diagnóstico de notificaciones/);assert.match(html,/Enviar notificación de prueba/);
  assert.match(reminders,/action=status/);assert.match(reminders,/lastDelivery/);
  assert.match(sw,/receiptToken/);assert.match(sw,/showNotification/);
  assert.match(push,/action==="receipt"/);assert.match(push,/nexo_push_worker_state/);
  assert.match(sql,/cron\.schedule/);assert.match(sql,/30 seconds/);assert.match(sql,/attempt_count<3/);
  assert.doesNotMatch((await read('dist/app.js'))+reminders+sw,/private_key|cron_token|service_role/i);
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
