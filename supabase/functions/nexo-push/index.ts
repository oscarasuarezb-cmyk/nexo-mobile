import webpush from "npm:web-push@3.6.7";
import {createClient} from "npm:@supabase/supabase-js@2.49.4";
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const cors={"Access-Control-Allow-Origin":"https://oscarasuarezb-cmyk.github.io","Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Content-Type":"application/json"};
function reply(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:cors})}
function equal(a:string,b:string){if(a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0}
function allowed(endpoint:string){try{const u=new URL(endpoint);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&["fcm.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"].includes(u.hostname)}catch{return false}}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 try{
 const {data:config,error}=await db.from("nexo_push_config").select("*").eq("id",1).single();if(error||!config)return reply({error:"Config unavailable"},503);
 const action=new URL(req.url).searchParams.get("action");
 if(action==="receipt"&&req.method==="POST"){
 const {token}=await req.json();if(typeof token!=="string"||!/^[0-9a-f-]{36}$/i.test(token))return reply({ok:false},400);
 const {data}=await db.from("nexo_push_deliveries").update({received_at:new Date().toISOString()}).eq("receipt_token",token).is("received_at",null).select("receipt_token").maybeSingle();
 return reply({ok:Boolean(data)});
 }
 if(action==="key"&&req.method==="GET"){
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer /i,"");const {data:{user}}=await db.auth.getUser(token);if(!user)return reply({error:"Unauthorized"},401);
 return config.public_key?reply({publicKey:config.public_key}):reply({error:"Not initialized"},503);
 }
 if(action==="test"&&req.method==="POST"){
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer /i,"");const {data:{user}}=await db.auth.getUser(token);if(!user)return reply({error:"Unauthorized"},401);
 const {endpoint}=await req.json();if(typeof endpoint!=="string"||!allowed(endpoint))return reply({ok:false,reason:"unsupported_endpoint"});
 const {data:s}=await db.from("nexo_push_subscriptions").select("*").eq("user_id",user.id).eq("endpoint",endpoint).maybeSingle();if(!s)return reply({ok:false,reason:"not_registered"});
 const {data:claimed}=await db.rpc("nexo_push_test_limit",{device_id:s.id});if(!claimed)return reply({ok:false,reason:"rate_limit"});
 try{webpush.setVapidDetails("https://oscarasuarezb-cmyk.github.io/nexo-mobile/",config.public_key,config.private_key);
 const result=await webpush.sendNotification({endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth_key}},JSON.stringify({tag:"nexo-test"}),{TTL:120,timeout:8000});return reply({ok:true,status:result.statusCode});
 }catch(e){const status=Number((e as any).statusCode)||0;const reason=[404,410].includes(status)?"subscription_expired":[401,403].includes(status)?"provider_auth":status?"provider_rejected":"transport_or_encryption";console.warn("NEXO push test failure",status,reason);if([404,410].includes(status))await db.from("nexo_push_subscriptions").delete().eq("id",s.id);return reply({ok:false,status,reason})}
 }
 if(action==="status"&&req.method==="POST"){
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer /i,"");const {data:{user}}=await db.auth.getUser(token);if(!user)return reply({error:"Unauthorized"},401);
 const {endpoint}=await req.json();const {data:subscription}=typeof endpoint==="string"?await db.from("nexo_push_subscriptions").select("id,created_at").eq("user_id",user.id).eq("endpoint",endpoint).maybeSingle():{data:null};
 const [{data:worker},{data:delivery}]=await Promise.all([db.from("nexo_push_worker_state").select("last_started_at,last_completed_at,last_error,last_sent,last_failed").eq("id",1).maybeSingle(),subscription?db.from("nexo_push_deliveries").select("sent_at,received_at,last_error,provider_status,due_at").eq("subscription_id",subscription.id).order("due_at",{ascending:false}).limit(1).maybeSingle():Promise.resolve({data:null})]);
 return reply({subscribed:Boolean(subscription),subscriptionCreatedAt:subscription?.created_at||null,worker:worker||null,lastDelivery:delivery||null});
 }
 if(req.method!=="POST"||!equal(req.headers.get("x-nexo-cron")||"",config.cron_token))return reply({error:"Unauthorized"},401);
 if(!config.public_key||!config.private_key){
 const keys=webpush.generateVAPIDKeys();const {error:e}=await db.from("nexo_push_config").update({public_key:keys.publicKey,private_key:keys.privateKey}).eq("id",1).is("public_key",null);if(e)throw e;return reply({initialized:true});
 }
 webpush.setVapidDetails("https://oscarasuarezb-cmyk.github.io/nexo-mobile/",config.public_key,config.private_key);
 const now=new Date().toISOString();
 await db.from("nexo_push_worker_state").upsert({id:1,last_started_at:now,last_error:null});
 const {data:jobs,error:jobsError}=await db.rpc("nexo_claim_push_jobs");if(jobsError)throw jobsError;
 let sent=0,failed=0;const errors=[];
 for(const j of jobs||[]){
 try{
 if(!allowed(j.endpoint))throw new Error("Unsupported endpoint");
 const {data:current}=await db.from("nexo_reminders").select("status,due_at").eq("id",j.reminder_id).maybeSingle();
 if(!current||current.status!=="pending"||Date.parse(current.due_at)!==Date.parse(j.due_at)){continue}
 const result=await webpush.sendNotification({endpoint:j.endpoint,keys:{p256dh:j.p256dh,auth:j.auth_key}},JSON.stringify({title:"NEXO · Recordatorio",body:"Tienes un recordatorio pendiente. Abre NEXO para revisarlo.",tag:j.reminder_id+":"+j.due_at,receiptToken:j.receipt_token,receiptUrl:`${Deno.env.get("SUPABASE_URL")}/functions/v1/nexo-push?action=receipt`}),{TTL:600,timeout:8000});
 await db.from("nexo_push_deliveries").update({sent_at:new Date().toISOString(),provider_status:result.statusCode,last_error:null,next_attempt_at:null}).match({reminder_id:j.reminder_id,subscription_id:j.subscription_id,due_at:j.due_at});sent++;
 }catch(e){failed++;const status=Number((e as any).statusCode)||0;const reason=status===404||status===410?"subscription_expired":status===401||status===403?"provider_auth":status===429?"rate_limit":status?"provider_rejected":"transport_or_encryption";errors.push({status,reason});console.warn("NEXO push failure",status,reason);if([404,410].includes((e as any).statusCode))await db.from("nexo_push_subscriptions").delete().eq("id",j.subscription_id);else await db.from("nexo_push_deliveries").update({last_error:reason,provider_status:status||null,next_attempt_at:new Date(Date.now()+Math.min(15,2**Math.max(0,Number(j.attempt_count)-1))*60000).toISOString()}).match({reminder_id:j.reminder_id,subscription_id:j.subscription_id,due_at:j.due_at});}
 }
 await db.from("nexo_push_worker_state").upsert({id:1,last_completed_at:new Date().toISOString(),last_error:errors[0]?.reason||null,last_sent:sent,last_failed:failed});
 return reply({sent,failed,errors,checkedAt:now});
 }catch(e){console.error("Push worker error",String((e as any)?.code||"runtime"));return reply({error:"Push worker failed"},500)}
});
