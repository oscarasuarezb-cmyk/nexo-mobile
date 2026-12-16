-- Isolated checks. All changes are rolled back before they are visible to Cron.
begin;
do $$
declare
  rid uuid := gen_random_uuid();
  uid uuid;
  attempts int;
begin
  select user_id into uid from public.nexo_push_subscriptions order by created_at limit 1;
  if uid is null then raise exception 'A registered device is required'; end if;
  insert into public.nexo_reminders(id,user_id,title,due_at,status,recurrence,source)
    values(rid,uid,'NEXO 04304 isolated',now()+interval '2 minutes','pending','once','nexo_ai');
  if exists(select from public.nexo_claim_push_jobs() where reminder_id=rid) then raise exception 'early'; end if;
  update public.nexo_reminders set due_at=now()-interval '2 seconds',status='completed' where id=rid;
  if exists(select from public.nexo_claim_push_jobs() where reminder_id=rid) then raise exception 'cancel'; end if;
  update public.nexo_reminders set status='pending' where id=rid;
  if not exists(select from public.nexo_claim_push_jobs() where reminder_id=rid) then raise exception 'first'; end if;
  if exists(select from public.nexo_claim_push_jobs() where reminder_id=rid) then raise exception 'overlap'; end if;
  for attempts in 2..3 loop
    update public.nexo_push_deliveries set next_attempt_at=now()-interval '1 second',last_error='rate_limit' where reminder_id=rid;
    if not exists(select from public.nexo_claim_push_jobs() j where j.reminder_id=rid and j.attempt_count=attempts) then raise exception 'retry'; end if;
  end loop;
  update public.nexo_push_deliveries set next_attempt_at=now()-interval '1 second' where reminder_id=rid;
  if exists(select from public.nexo_claim_push_jobs() where reminder_id=rid) then raise exception 'exhaustion'; end if;
  update public.nexo_reminders set due_at=now()-interval '1 second' where id=rid;
  if not exists(select from public.nexo_claim_push_jobs() where reminder_id=rid and attempt_count=1) then raise exception 'new occurrence'; end if;
  update public.nexo_push_deliveries set sent_at=now(),next_attempt_at=null where reminder_id=rid;
  if exists(select from public.nexo_claim_push_jobs() where reminder_id=rid) then raise exception 'duplicate'; end if;
  if has_function_privilege('anon','public.nexo_claim_push_jobs()','execute')
    or has_function_privilege('authenticated','public.nexo_dispatch_push()','execute') then raise exception 'unauthorized'; end if;
end $$;
rollback;
