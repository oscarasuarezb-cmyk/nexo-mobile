create table public.nexo_reminders (
id uuid primary key default gen_random_uuid(),
user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
title text not null check (length(btrim(title)) between 1 and 2000),
due_at timestamptz not null,
recurrence text not null default 'once' check (recurrence in ('once','daily','weekly','monthly')),
status text not null default 'pending' check (status in ('pending','completed')),
source text not null default 'manual' check (source in ('manual','voice')),
created_at timestamptz not null default now(),
updated_at timestamptz not null default now()
);
alter table public.nexo_reminders enable row level security;
revoke all on public.nexo_reminders from anon, authenticated;
grant select,insert,update,delete on public.nexo_reminders to authenticated;
create policy reminders_select on public.nexo_reminders for select to authenticated using ((select auth.uid())=user_id);
create policy reminders_insert on public.nexo_reminders for insert to authenticated with check ((select auth.uid())=user_id);
create policy reminders_update on public.nexo_reminders for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create policy reminders_delete on public.nexo_reminders for delete to authenticated using ((select auth.uid())=user_id);
create index nexo_reminders_user_due on public.nexo_reminders(user_id,status,due_at);;
