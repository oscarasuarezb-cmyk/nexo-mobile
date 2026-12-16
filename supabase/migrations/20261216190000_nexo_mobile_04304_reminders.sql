-- Preserve the delivery identity and give a worker an exclusive retry window.
alter table public.nexo_reminders add column if not exists task_id text;
alter table public.nexo_push_deliveries add column if not exists opened_at timestamptz,
  add column if not exists shown_at timestamptz,
  add column if not exists display_error text;

create or replace function public.nexo_claim_push_jobs()
returns table(reminder_id uuid,subscription_id uuid,due_at timestamptz,endpoint text,p256dh text,auth_key text,receipt_token uuid,attempt_count integer)
language sql security definer set search_path='' as $$
  with candidates as (
    select r.id rid,s.id sid,r.due_at due
    from public.nexo_reminders r
    join public.nexo_push_subscriptions s on s.user_id=r.user_id
    left join public.nexo_push_deliveries d on d.reminder_id=r.id and d.subscription_id=s.id and d.due_at=r.due_at
    where r.status='pending' and r.due_at<=now() and r.due_at>=now()-interval '1 day' and r.due_at>=s.created_at
      and (d.reminder_id is null or (d.sent_at is null and d.received_at is null and d.attempt_count<3 and coalesce(d.next_attempt_at,'epoch'::timestamptz)<=now()))
    order by r.due_at, r.id, s.id limit 10
  ), claimed as (
    insert into public.nexo_push_deliveries(reminder_id,subscription_id,due_at,attempt_count,last_attempt_at,next_attempt_at)
    select rid,sid,due,1,now(),now()+interval '3 minutes' from candidates
    on conflict(reminder_id,subscription_id,due_at) do update
      set attempt_count=public.nexo_push_deliveries.attempt_count+1,last_attempt_at=now(),next_attempt_at=now()+interval '3 minutes',last_error=null
      where public.nexo_push_deliveries.sent_at is null and public.nexo_push_deliveries.attempt_count<3
        and public.nexo_push_deliveries.received_at is null
        and coalesce(public.nexo_push_deliveries.next_attempt_at,'epoch'::timestamptz)<=now()
    returning public.nexo_push_deliveries.reminder_id,public.nexo_push_deliveries.subscription_id,
      public.nexo_push_deliveries.due_at,public.nexo_push_deliveries.receipt_token,public.nexo_push_deliveries.attempt_count
  )
  select c.reminder_id,c.subscription_id,c.due_at,s.endpoint,s.p256dh,s.auth_key,c.receipt_token,c.attempt_count
  from claimed c join public.nexo_push_subscriptions s on s.id=c.subscription_id
$$;
revoke all on function public.nexo_claim_push_jobs() from public,anon,authenticated;
grant execute on function public.nexo_claim_push_jobs() to service_role;


-- Keep just the authenticated dispatcher. Remove any inline secret from the inactive job.
do $$
declare legacy bigint;
begin
  if not exists (select from cron.job where jobname='nexo-push-every-30-seconds'
    and active and schedule='30 seconds' and command like '%nexo_dispatch_push()%') then
    raise exception 'Expected 30s dispatcher missing';
  end if;
  select jobid into legacy from cron.job where jobname='nexo-push-every-minute'
    and command like '%nexo-push%' and command like '%x-nexo-cron%';
  if legacy is not null then
    perform cron.alter_job(legacy,command:='select public.nexo_dispatch_push()',active:=false);
  end if;
end $$;
