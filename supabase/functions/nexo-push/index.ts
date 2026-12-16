import webpush from "npm:web-push@3.6.7";
import {createClient} from "npm:@supabase/supabase-js@2.49.4";
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const cors={"Access-Control-Allow-Origin":"https://oscarasuarezb-cmyk.github.io","Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Content-Type":"application/json"};
function reply(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:cors})}
function equal(a:string,b:string){if(a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0}
function allowed(endpoint:string){try{const u=new URL(endpoint);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&["fcm.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"].includes(u.hostname)}catch{return false}}
const site="https://oscarasuarezb-cmyk.github.io/nexo-mobile/";
const timestamp=()=>new Date().toISOString();
function checked(result:any){
  if(result.error)throw result.error;
  return result.data;
}
function reason(status:number){
  if([404,410].includes(status))return "subscription_expired";
  if([401,403].includes(status))return "provider_auth";
  if(status===429)return "rate_limit";
  return status?"provider_rejected":"transport_or_encryption";
}
// Both entry points use the same VAPID identity, visible priority and private payload.
async function send(s:any,config:any,job?:any){
  if(!allowed(s.endpoint))return {ok:false,status:0,reason:"unsupported_endpoint"};
  const payload=job?{
    tag:job.reminder_id+":"+job.due_at,reminderId:job.reminder_id,
    receiptToken:job.receipt_token,receiptUrl:Deno.env.get("SUPABASE_URL")+"/functions/v1/nexo-push?action=receipt"
  }:{tag:"nexo-test"};
  try{
    const result=await webpush.sendNotification(
      {endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth_key}},
      JSON.stringify(payload),{TTL:3600,urgency:"high",timeout:8000,
        vapidDetails:{subject:site,publicKey:config.public_key,privateKey:config.private_key}});
    return {ok:true,status:result.statusCode,reason:null};
  }catch(e){
    const status=Number((e as any).statusCode)||0;
    return {ok:false,status,reason:reason(status)};
  }
}
async function receipt(req:Request){
  const {token,event="received"}=await req.json();
  if(typeof token!=="string"||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(token))return reply({ok:false},400);
  const now=timestamp();
  const changes:Record<string,unknown>={received_at:now};
  if(event==="shown")Object.assign(changes,{shown_at:now,display_error:null});
  else if(event==="failed")changes.display_error="show_failed";
  else if(event==="opened"){
    checked(await db.from("nexo_push_deliveries").update({opened_at:now}).eq("receipt_token",token).is("opened_at",null));
    return reply({ok:true});
  }else if(event!=="received")return reply({ok:false},400);
  checked(await db.from("nexo_push_deliveries").update(changes).eq("receipt_token",token).is("received_at",null));
  return reply({ok:true});
}
async function diagnostic(userId:string,subscription:any){
  const [worker,delivery,next]=await Promise.all([
    db.from("nexo_push_worker_state").select("last_started_at,last_completed_at,last_error").eq("id",1).maybeSingle(),
    subscription?db.from("nexo_push_deliveries")
      .select("due_at,last_attempt_at,attempt_count,next_attempt_at,sent_at,received_at,shown_at,opened_at,display_error,provider_status,last_error")
      .eq("subscription_id",subscription.id).order("last_attempt_at",{ascending:false,nullsFirst:false}).limit(1).maybeSingle():{data:null},
    db.from("nexo_reminders").select("due_at").eq("user_id",userId).eq("status","pending")
      .gt("due_at",timestamp()).order("due_at").limit(1).maybeSingle()
  ]);
  return reply({subscribed:!!subscription,worker:checked(worker),lastDelivery:checked(delivery),next:checked(next),serverTime:timestamp()});
}
async function dispatch(config:any){
  const heartbeat=(v:any)=>db.from("nexo_push_worker_state").upsert({id:1,...v});
  checked(await heartbeat({last_started_at:timestamp()}));
  let sent=0,failed=0,lastError=null;
  try{
    const jobs=checked(await db.rpc("nexo_claim_push_jobs"));
    for(const j of jobs){
      const current=checked(await db.from("nexo_reminders").select("status,due_at,user_id").eq("id",j.reminder_id).maybeSingle());
      if(current?.status!=="pending"||Date.parse(current.due_at)!==Date.parse(j.due_at))continue;
      const sub=checked(await db.from("nexo_push_subscriptions").select("id,endpoint,p256dh,auth_key")
        .eq("id",j.subscription_id).eq("user_id",current.user_id).maybeSingle());
      if(!sub)continue;
      const result=await send(sub,config,j);
      const retry=!result.ok&&j.attempt_count<3&&result.reason!=="unsupported_endpoint"&&
        (!result.status||[408,429].includes(result.status)||result.status>=500);
      const next=retry?new Date(Date.now()+60000*2**(j.attempt_count-1)).toISOString():null;
      checked(await db.from("nexo_push_deliveries").update({
        sent_at:result.ok?timestamp():null,provider_status:result.status||null,last_error:result.reason,
        next_attempt_at:!result.ok&&!retry?"infinity":next
      }).eq("receipt_token",j.receipt_token).eq("attempt_count",j.attempt_count).is("sent_at",null));
      if(result.ok)sent++;
      else{
        failed++;
        lastError=result.reason;
        if(result.reason==="subscription_expired")checked(await db.from("nexo_push_subscriptions").delete().eq("id",sub.id));
      }
    }
    checked(await heartbeat({last_completed_at:timestamp(),last_error:lastError,last_sent:sent,last_failed:failed}));
    return reply({sent,failed});
  }catch(e){
    await heartbeat({last_error:"worker_failed"});
    throw e;
  }
}
Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  try{
    const action=new URL(req.url).searchParams.get("action");
    if(action==="receipt"&&req.method==="POST")return await receipt(req);
    const config=checked(await db.from("nexo_push_config").select("*").eq("id",1).single());
    if(!action){
      if(req.method!=="POST"||!config.cron_token||!equal(req.headers.get("x-nexo-cron")||"",config.cron_token))
        return reply({error:"Unauthorized"},401);
      return await dispatch(config);
    }
    const token=(req.headers.get("Authorization")||"").replace(/^Bearer /i,"");
    if(!token)return reply({error:"Unauthorized"},401);
    const {data:{user}}=await db.auth.getUser(token);
    if(!user)return reply({error:"Unauthorized"},401);
    if(action==="key"&&req.method==="GET")return reply({publicKey:config.public_key});
    if(req.method!=="POST"||!["test","status"].includes(action))return reply({ok:false},400);
    const {endpoint}=await req.json();
    const s=typeof endpoint==="string"&&allowed(endpoint)?checked(await db.from("nexo_push_subscriptions")
      .select("id,endpoint,p256dh,auth_key").eq("user_id",user.id).eq("endpoint",endpoint).maybeSingle()):null;
    if(action==="status")return await diagnostic(user.id,s);
    if(!s)return reply({ok:false,reason:"not_registered"});
    if(!checked(await db.rpc("nexo_push_test_limit",{device_id:s.id})))return reply({ok:false,reason:"rate_limit"});
    const result=await send(s,config);
    if(result.reason==="subscription_expired")checked(await db.from("nexo_push_subscriptions").delete().eq("id",s.id));
    return reply(result);
  }catch(e){
    if(e instanceof SyntaxError)return reply({ok:false},400);
    console.error("Push worker error",String((e as any)?.code||"runtime"));
    return reply({error:"Push worker failed"},500);
  }
});
