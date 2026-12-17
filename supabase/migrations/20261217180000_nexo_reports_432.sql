-- V43.2. Owner-scoped, append-only reports. No changes to the existing board schema.
create table public.nexo_reports (
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check (kind in ('report','rules','action','request')),
 id text not null check (length(id) between 1 and 128),
 body jsonb not null check(jsonb_typeof(body)='object' and octet_length(body::text)<=4000000),
 rev bigint generated always as identity,
 updated_at timestamptz not null default clock_timestamp(),
 primary key(user_id,kind,id),unique(user_id,rev)
);
alter table public.nexo_reports enable row level security;
revoke all on public.nexo_reports from public,anon,authenticated;
grant select on public.nexo_reports to authenticated;
create policy nexo_reports_owner on public.nexo_reports for select to authenticated using ((select auth.uid())=user_id);

create function public.nexo_report_put(record_kind text, record_id text, payload jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); inserted int;
begin
 if u is null or record_kind not in ('report','rules','request') or jsonb_typeof(payload) is distinct from 'object'
    or (record_kind='rules' and record_id<>'desktop')
    or (record_kind<>'rules' and record_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    or payload::text ~* '"(audio|transcript|file_?path|access_token|refresh_token|private_key|outlook|mail_body)"\s*:' then
   raise exception 'Invalid report'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,432));
 if record_kind='request' then
   insert into public.nexo_reports(user_id,kind,id,body) values(u,'request',record_id,'{}') on conflict do nothing;
   get diagnostics inserted=row_count;
   return inserted=1;
 elsif record_kind='rules' then
   if jsonb_typeof(payload->'settings') is distinct from 'object' or jsonb_typeof(payload->'evidence') is distinct from 'array'
   or jsonb_typeof(payload->'states') is distinct from 'array' then raise exception 'Invalid rules'; end if;
   insert into public.nexo_reports as r(user_id,kind,id,body) values(u,'rules',record_id,payload)
   on conflict(user_id,kind,id) do update set body=excluded.body,rev=default,updated_at=clock_timestamp() where r.body<>excluded.body;
   return true;
 end if;
 if payload->>'id' is distinct from record_id or coalesce(length(trim(payload->>'name')),0) not between 1 and 200
    or (payload->>'createdAt')::timestamptz is null or jsonb_typeof(payload->'snapshot') is distinct from 'object'
    or jsonb_typeof(payload#>'{snapshot,indicators}') is distinct from 'object'
    or payload#>'{snapshot,indicators}' is distinct from payload->'indicators'
    or jsonb_typeof(payload#>'{snapshot,tasks}') is distinct from 'array'
    or jsonb_typeof(payload#>'{snapshot,groups}') is distinct from 'object'
    or jsonb_typeof(payload->'actions') is distinct from 'array' or jsonb_array_length(payload->'actions')>10
    or (select count(distinct a->>'id') from jsonb_array_elements(payload->'actions') a)<>jsonb_array_length(payload->'actions')
    then raise exception 'Invalid snapshot'; end if;
 if exists(select from jsonb_array_elements(payload->'actions') a where
    coalesce(a->>'field','') not in ('priority','dueDate','responsible') or not exists(
     select from jsonb_array_elements(payload#>'{snapshot,tasks}') t
     where t->>'id'=a->>'taskId' and t->>'pageId'=a->>'boardId' and public.nexo_can_edit_board(t->>'pageId')
    )) then raise exception 'Unauthorized target'; end if;
 insert into public.nexo_reports(user_id,kind,id,body) values(u,'report',record_id,payload) on conflict do nothing;
 return exists(select from public.nexo_reports where user_id=u and kind='report' and id=record_id and body=payload);
end $$;

-- A decision and its one-field change share the lock, version and transaction.
create function public.nexo_report_decide(report_id text, action_id uuid, decision text, proposed text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); target jsonb; ack jsonb; b public.nexo_shared_boards; field_name text; slot int; c jsonb; stamp text;
begin
 if u is null or decision is null or decision not in ('executed','cancelled') then raise exception 'Unauthorized'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,432));
 select a into target from public.nexo_reports r cross join lateral jsonb_array_elements(r.body->'actions') a
 where r.user_id=u and r.kind='report' and r.id=report_id and a->>'id'=action_id::text;
 if target is null then raise exception 'Unknown action';end if;
 select body into ack from public.nexo_reports where user_id=u and kind='action' and id=action_id::text;
 if ack is not null then
  if ack->>'reportId'<>report_id then raise exception 'Duplicate action';end if;
  return ack;
 end if;
 stamp:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 field_name:=target->>'field';
 if decision='executed' then
   if not coalesce(public.nexo_can_edit_board(target->>'boardId'),false) then raise exception 'Unauthorized';end if;
   select * into b from public.nexo_shared_boards where id=target->>'boardId' for update;
   if b.id is null or b.version is distinct from (target->>'version')::bigint then raise exception 'Stale task'; end if;
   select (ord-1)::int,card into slot,c from jsonb_array_elements(b.snapshot->'boardCards') with ordinality items(card,ord)
    where card->>'id'=target->>'taskId' and card->>'pageId'=b.id;
   if c is null or c->>'updatedAt' is distinct from target->>'updatedAt' or field_name is null
    or field_name not in ('priority','dueDate','responsible') or proposed is null or length(trim(proposed)) not between 1 and 140
    or (field_name='priority' and proposed not in ('Urgente','Alta','Media','Baja','Sin definir'))
    or (field_name='dueDate' and (proposed !~ '^\d{4}-\d{2}-\d{2}$' or proposed::date::text<>proposed))
    then raise exception 'Invalid or stale task';end if;
   c:=c||jsonb_build_object(field_name,trim(proposed),'updatedAt',stamp);
   update public.nexo_shared_boards set snapshot=jsonb_set(b.snapshot,array['boardCards',slot::text],c),
      version=b.version+1,updated_by=u,updated_at=clock_timestamp() where id=b.id and version=b.version;
   if not found then raise exception 'Stale task'; end if;
 end if;
 ack:=jsonb_build_object('reportId',report_id,'actionId',action_id,'status',decision,'at',stamp,'value',case when decision='executed' then trim(proposed) end);
 insert into public.nexo_reports(user_id,kind,id,body) values(u,'action',action_id::text,ack);
 return ack;
end $$;
revoke all on function public.nexo_report_put(text,text,jsonb),public.nexo_report_decide(text,uuid,text,text) from public,anon;
grant execute on function public.nexo_report_put(text,text,jsonb),public.nexo_report_decide(text,uuid,text,text) to authenticated;
