-- NEXO Mobile 0.43.0. Historial preparado para la sincronización 0.43.1.
create table if not exists public.nexo_mobile_ai_conversations (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  payload jsonb not null default '{"schemaVersion":1,"messages":[]}'::jsonb,
  version bigint not null default 1 check (version > 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.nexo_mobile_ai_action_receipts (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  action_type text not null,
  target_id text not null default '',
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  unique(user_id,id)
);

alter table public.nexo_mobile_ai_conversations enable row level security;
alter table public.nexo_mobile_ai_action_receipts enable row level security;
revoke all on public.nexo_mobile_ai_conversations, public.nexo_mobile_ai_action_receipts from anon, authenticated;
grant select,insert,update,delete on public.nexo_mobile_ai_conversations to authenticated;
grant select,insert on public.nexo_mobile_ai_action_receipts to authenticated;

create policy "Users manage their mobile AI conversations" on public.nexo_mobile_ai_conversations
for all to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create policy "Users read their mobile AI receipts" on public.nexo_mobile_ai_action_receipts
for select to authenticated using ((select auth.uid())=user_id);
create policy "Users create their mobile AI receipts" on public.nexo_mobile_ai_action_receipts
for insert to authenticated with check ((select auth.uid())=user_id);

create index if not exists nexo_mobile_ai_conversations_user_updated_idx
on public.nexo_mobile_ai_conversations(user_id,updated_at desc);

-- Movimiento atómico: conserva el identificador y evita recreaciones por sincronización.
create or replace function public.nexo_mobile_move_task(
  source_board_id text, destination_board_id text, task_id text,
  destination_status text default 'Sin empezar', expected_source_version bigint default null,
  expected_destination_version bigint default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare source_row public.nexo_shared_boards; destination_row public.nexo_shared_boards;
  moving jsonb; column_id text; root_id text; now_utc timestamptz:=timezone('utc',now());
begin
  if not public.nexo_can_edit_board(source_board_id) or not public.nexo_can_edit_board(destination_board_id) then
    raise exception 'No tienes permiso para mover esta tarea';
  end if;
  select * into source_row from public.nexo_shared_boards where id=source_board_id for update;
  if source_board_id=destination_board_id then destination_row:=source_row;
  else select * into destination_row from public.nexo_shared_boards where id=destination_board_id for update; end if;
  if source_row.id is null or destination_row.id is null then raise exception 'Tablero no disponible'; end if;
  if expected_source_version is not null and source_row.version<>expected_source_version then raise exception 'El tablero de origen cambió'; end if;
  if expected_destination_version is not null and destination_row.version<>expected_destination_version then raise exception 'El tablero de destino cambió'; end if;
  select value into moving from jsonb_array_elements(coalesce(source_row.snapshot->'boardCards','[]'::jsonb)) where value->>'id'=task_id limit 1;
  if moving is null then raise exception 'La tarea no existe'; end if;
  select value->>'id' into column_id from jsonb_array_elements(coalesce(destination_row.snapshot->'boardColumns','[]'::jsonb)) where value->>'name'=destination_status or value->>'title'=destination_status limit 1;
  if column_id is null then select value->>'id' into column_id from jsonb_array_elements(coalesce(destination_row.snapshot->'boardColumns','[]'::jsonb)) limit 1; end if;
  root_id:=coalesce(destination_row.snapshot->>'rootPageId',moving->>'pageId');
  moving:=moving||jsonb_build_object('columnId',column_id,'pageId',root_id,'updatedAt',now_utc);
  if source_board_id=destination_board_id then
    update public.nexo_shared_boards set snapshot=jsonb_set(source_row.snapshot,'{boardCards}',
      coalesce((select jsonb_agg(case when value->>'id'=task_id then moving else value end) from jsonb_array_elements(coalesce(source_row.snapshot->'boardCards','[]'::jsonb))), '[]'::jsonb)),
      version=version+1,updated_by=(select auth.uid()),updated_at=now_utc where id=source_board_id;
  else
    update public.nexo_shared_boards set snapshot=jsonb_set(source_row.snapshot,'{boardCards}',
      coalesce((select jsonb_agg(value) from jsonb_array_elements(coalesce(source_row.snapshot->'boardCards','[]'::jsonb)) where value->>'id'<>task_id),'[]'::jsonb)),
      version=version+1,updated_by=(select auth.uid()),updated_at=now_utc where id=source_board_id;
    update public.nexo_shared_boards set snapshot=jsonb_set(destination_row.snapshot,'{boardCards}',
      jsonb_build_array(moving)||coalesce(destination_row.snapshot->'boardCards','[]'::jsonb)),
      version=version+1,updated_by=(select auth.uid()),updated_at=now_utc where id=destination_board_id;
  end if;
  return jsonb_build_object('taskId',task_id,'sourceBoardId',source_board_id,'destinationBoardId',destination_board_id,'movedAt',now_utc);
end; $$;
revoke all on function public.nexo_mobile_move_task(text,text,text,text,bigint,bigint) from public;
grant execute on function public.nexo_mobile_move_task(text,text,text,text,bigint,bigint) to authenticated;

