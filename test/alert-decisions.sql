-- Synthetic account in an isolated local instance only. No production data needed.
begin;
insert into auth.users(id) values('7992bb61-c985-400b-b512-3de985319672');
select set_config('request.jwt.claim.sub','7992bb61-c985-400b-b512-3de985319672',true);
set local role authenticated;
do $$
declare
 u uuid:=auth.uid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 d uuid:=gen_random_uuid(); k text:='overdue:'||repeat('x',140); profile jsonb;
 ack jsonb; later jsonb; saved jsonb; rev1 bigint;
begin
 if has_table_privilege('authenticated','public.nexo_reports','update') or
   has_function_privilege('anon','public.nexo_alert_apply(uuid,text,uuid,uuid,text)','execute') or
   has_function_privilege('anon','public.nexo_rules_put_if_current(jsonb,bigint)','execute')
 then raise exception 'Unexpected privileges'; end if;
 profile:=jsonb_build_object('settings','{}'::jsonb,'evidence','[]'::jsonb,'states',
   jsonb_build_array(jsonb_build_array(k,jsonb_build_object('decisionId',a,'state','pending'))));
 if not public.nexo_rules_put_if_current(profile,0) then raise exception 'Profile missing'; end if;
 ack:=public.nexo_alert_apply(u,k,a,b,'reviewed');
 rev1:=(ack->>'rev')::bigint;
 if (ack#>>'{body,decisionId}')::uuid is distinct from b or ack#>>'{body,state}' is distinct from 'reviewed'
   or length(ack->>'id')<>64 or ack is distinct from public.nexo_alert_apply(u,k,a,b,'reviewed')
 then raise exception 'Invalid receipt'; end if;
 if public.nexo_rules_put_if_current(profile,0) then raise exception 'Stale snapshot accepted'; end if;
 begin
   perform public.nexo_alert_apply(u,k,a,c,'dismissed');raise exception 'Stale decision accepted';
 exception when others then if sqlerrm<>'Stale alert' then raise;end if;end;
 begin
   perform public.nexo_alert_apply(u,'unknown',b,c,'reviewed');raise exception 'Unknown key accepted';
 exception when others then if sqlerrm<>'Stale alert' then raise;end if;end;
 begin
   perform public.nexo_alert_apply(u,k,b,c,'reviewed');raise exception 'Redundant transition';
 exception when others then if sqlerrm<>'Stale alert' then raise;end if;end;
 later:=public.nexo_alert_apply(u,k,b,c,'snoozed');
 if (later#>>'{body,snoozedUntil}')::timestamptz-(later#>>'{body,updatedAt}')::timestamptz<>interval '24 hours'
  or later is distinct from public.nexo_alert_apply(u,k,b,c,'snoozed')
  or (later#>>'{body,baseDecisionId}')::uuid<>a or (later->>'rev')::bigint<=rev1
  or public.nexo_rules_put_if_current(profile,rev1) then raise exception 'Invalid snooze or race'; end if;
 select body into saved from public.nexo_reports where kind='rules';
 if saved is distinct from profile or (select count(*) from public.nexo_reports where kind='alert')<>1
 then raise exception 'Rules overwritten or duplicate decision'; end if;
 profile:=jsonb_set(jsonb_set(profile,'{states,0,1,decisionId}',to_jsonb(c)),'{states,0,1,state}','"snoozed"');
 if not public.nexo_rules_put_if_current(profile,(later->>'rev')::bigint) then raise exception 'Current snapshot refused';end if;
 if public.nexo_alert_apply(u,k,b,c,'snoozed') is distinct from later then raise exception 'Replay after Desktop';end if;
 ack:=public.nexo_alert_apply(u,k,c,d,'dismissed');
 if (ack#>>'{body,baseDecisionId}')::uuid<>c or ack#>>'{body,state}'<>'dismissed'
 then raise exception 'Unexpected base after Desktop';end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 if exists(select from public.nexo_reports) then raise exception 'RLS failed';end if;
 begin
   perform public.nexo_alert_apply(u,k,d,gen_random_uuid(),'reviewed');raise exception 'Wrong account';
 exception when others then if sqlerrm<>'Unauthorized' then raise;end if;end;
 begin
   perform public.nexo_alert_apply(auth.uid(),k,d,gen_random_uuid(),'reviewed');raise exception 'Cross-account change';
 exception when others then if sqlerrm<>'Stale alert' then raise;end if;end;
end $$;
rollback;
