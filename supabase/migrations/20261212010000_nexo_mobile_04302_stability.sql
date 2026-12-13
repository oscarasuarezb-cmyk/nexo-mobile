-- NEXO Mobile 0.43.0.2: reliable server-side push scheduling and diagnostics.
-- Reversible: see RESTAURACION_0.43.0.2.md.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

revoke execute on function public.nexo_mobile_move_task(text,text,text,text,bigint,bigint) from anon;
grant execute on function public.nexo_mobile_move_task(text,text,text,text,bigint,bigint) to authenticated;

alter table public.nexo_reminders drop constraint if exists nexo_reminders_source_check;
alter table public.nexo_reminders add constraint nexo_reminders_source_check
  check (source in ('manual','voice','nexo_ai'));

alter table public.nexo_push_deliveries alter column sent_at drop not null;
alter table public.nexo_push_deliveries alter column sent_at drop default;
alter table public.nexo_push_deliveries add column if not exists received_at timestamptz;
alter table public.nexo_push_deliveries add column if not exists provider_status integer;
alter table public.nexo_push_deliveries add column if not exists last_error text;
alter table public.nexo_push_deliveries add column if not exists attempt_count integer not null default 0;
alter table public.nexo_push_deliveries add column if not exists last_attempt_at timestamptz;
alter table public.nexo_push_deliveries add column if not exists next_attempt_at timestamptz;
alter table public.nexo_push_deliveries add column if not exists receipt_token uuid not null default gen_random_uuid();
create unique index if not exists nexo_push_deliveries_receipt_token_idx on public.nexo_push_deliveries(receipt_token);

create table if not exists public.nexo_push_worker_state (
  id integer primary key check (id=1),
  last_started_at timestamptz,
  last_completed_at timestamptz,
  last_error text,
  last_sent integer not null default 0,
  last_failed integer not null default 0
);
alter table public.nexo_push_worker_state enable row level security;
revoke all on public.nexo_push_worker_state from anon,authenticated;
grant all on public.nexo_push_worker_state to service_role;
insert into public.nexo_push_worker_state(id) values(1) on conflict(id) do nothing;

drop function if exists public.nexo_claim_push_jobs();
create function public.nexo_claim_push_jobs()
returns table(reminder_id uuid,subscription_id uuid,due_at timestamptz,endpoint text,p256dh text,auth_key text,receipt_token uuid,attempt_count integer)
language sql security definer set search_path='' as $$
  with candidates as (
    select r.id rid,s.id sid,r.due_at due
    from public.nexo_reminders r
    join public.nexo_push_subscriptions s on s.user_id=r.user_id
    left join public.nexo_push_deliveries d on d.reminder_id=r.id and d.subscription_id=s.id and d.due_at=r.due_at
    where r.status='pending' and r.due_at<=now() and r.due_at>=now()-interval '1 day' and r.due_at>=s.created_at
      and (d.reminder_id is null or (d.sent_at is null and d.attempt_count<3 and coalesce(d.next_attempt_at,'epoch'::timestamptz)<=now()))
    order by r.due_at limit 20
  ), claimed as (
    insert into public.nexo_push_deliveries(reminder_id,subscription_id,due_at,attempt_count,last_attempt_at,next_attempt_at)
    select rid,sid,due,1,now(),null from candidates
    on conflict(reminder_id,subscription_id,due_at) do update
      set attempt_count=public.nexo_push_deliveries.attempt_count+1,last_attempt_at=now(),next_attempt_at=null,last_error=null
      where public.nexo_push_deliveries.sent_at is null and public.nexo_push_deliveries.attempt_count<3
    returning public.nexo_push_deliveries.reminder_id,public.nexo_push_deliveries.subscription_id,
      public.nexo_push_deliveries.due_at,public.nexo_push_deliveries.receipt_token,public.nexo_push_deliveries.attempt_count
  )
  select c.reminder_id,c.subscription_id,c.due_at,s.endpoint,s.p256dh,s.auth_key,c.receipt_token,c.attempt_count
  from claimed c join public.nexo_push_subscriptions s on s.id=c.subscription_id
$$;
revoke all on function public.nexo_claim_push_jobs() from public,anon,authenticated;
grant execute on function public.nexo_claim_push_jobs() to service_role;

create or replace function public.nexo_dispatch_push()
returns bigint language plpgsql security definer set search_path='' as $$
declare request_id bigint; token text;
begin
  select cron_token into token from public.nexo_push_config where id=1;
  if token is null then raise exception 'NEXO push cron token is not configured'; end if;
  select net.http_post(
    url:='https://ejixleqymofmjkhitkfq.supabase.co/functions/v1/nexo-push',
    headers:=jsonb_build_object('Content-Type','application/json','x-nexo-cron',token),
    body:='{}'::jsonb,
    timeout_milliseconds:=15000
  ) into request_id;
  return request_id;
end $$;
revoke all on function public.nexo_dispatch_push() from public,anon,authenticated;
grant execute on function public.nexo_dispatch_push() to service_role;

do $$
begin
  perform cron.unschedule('nexo-push-every-30-seconds');
exception when others then null;
end $$;
select cron.schedule('nexo-push-every-30-seconds','30 seconds',$$select public.nexo_dispatch_push()$$);
