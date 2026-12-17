-- V43.1. Owner-scoped materialized feed. A lock per owner orders revisions by commit.
create table public.nexo_history (
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('thread','message','action','group','meeting','name','assignment','section')),
 id text not null check(char_length(id) between 1 and 256),
 parent text not null default '',
 body jsonb not null check(jsonb_typeof(body)='object' and octet_length(body::text)<=512000),
 rev bigint generated always as identity,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key(user_id,kind,id), unique(user_id,rev)
);
alter table public.nexo_history enable row level security;
revoke all on public.nexo_history from public,anon,authenticated;
grant select on public.nexo_history to authenticated;
create policy history_owner on public.nexo_history for select to authenticated using((select auth.uid())=user_id);
create index nexo_history_parent on public.nexo_history(user_id,kind,parent);
create table public.nexo_history_claims (
 user_id uuid not null references auth.users(id) on delete cascade,
 action_id uuid not null, claimed_at timestamptz not null default now(),
 primary key(user_id,action_id)
);
alter table public.nexo_history_claims enable row level security;
revoke all on public.nexo_history_claims from public,anon,authenticated;

create function public.nexo_history_write(batch jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; k text; key_id text; p text; b jsonb;
 old public.nexo_history; out_rows jsonb:='[]'; expected bigint; parent_kind text;
begin
 if u is null or jsonb_typeof(batch) is distinct from 'array' or jsonb_array_length(batch)>50 or octet_length(batch::text)>1000000 then raise exception 'Invalid batch'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,431));
 for item in select value from jsonb_array_elements(batch) loop
  k:=item->>'kind'; key_id:=item->>'id'; p:=coalesce(item->>'parent',''); b:=item->'body'; expected:=coalesce((item->>'base')::bigint,0);
  if key_id !~ '^[a-zA-Z0-9_:-]+$' or jsonb_typeof(b) is distinct from 'object'
     or b::text ~* '"(file_?path|audio|audio_?path|microphone_audio_path|application_audio_path|access_token|refresh_token|private_key)"\s*:'
     or b::text ~* 'data:audio/' then raise exception 'Invalid history record'; end if;
  parent_kind:=case when k in ('message','action') then 'thread' when k in ('name','assignment','section') then 'meeting' end;
  if (parent_kind is null and p<>'') or (parent_kind is not null and not exists(
      select from public.nexo_history where user_id=u and kind=parent_kind and id=p))
    or (k in ('name','assignment') and p<>key_id) then raise exception 'Invalid owner or parent'; end if;
  if k='assignment' and coalesce(b->>'groupId','')<>'' and not exists(
     select from public.nexo_history where user_id=u and kind='group' and id=b->>'groupId'
       and (b->>'manual' is distinct from 'true' or body->>'kind'='custom')) then raise exception 'Invalid group'; end if;
  if k in ('thread','name') and coalesce(length(trim(b->>'title')),0) not between 1 and 350 then raise exception 'Invalid title'; end if;
  if k='message' and (coalesce(b->>'role','') not in ('user','assistant') or jsonb_typeof(b->'content') is distinct from 'string'
      or (b->>'createdAt')::timestamptz is null or jsonb_typeof(b->'references') is distinct from 'array') then raise exception 'Invalid message'; end if;
  if k='action' and coalesce(b->>'status','') not in ('proposed','pending','confirmed','executing','executed','cancelled','failed') then raise exception 'Invalid status'; end if;
  select * into old from public.nexo_history where user_id=u and kind=k and id=key_id;
  if old.rev is not null and old.parent<>p then raise exception 'Parent mismatch'; end if;
  if old.rev is null and expected=0 then
    insert into public.nexo_history(user_id,kind,id,parent,body) values(u,k,key_id,p,b) returning * into old;
  elsif old.rev=expected and old.body<>b and k<>'message'
    and not (k='action' and (old.body->>'status' in ('executed','cancelled','failed') or old.body->>'origin' is distinct from b->>'origin'))
    and not (k='assignment' and old.body->>'manual'='true' and b->>'manual'='false' and b->>'release' is distinct from 'true') then
    update public.nexo_history set body=b,rev=default,updated_at=clock_timestamp()
      where user_id=u and kind=k and id=key_id returning * into old;
  end if;
  out_rows:=out_rows||jsonb_build_array(jsonb_build_object('kind',k,'id',key_id,'rev',old.rev,'ok',coalesce(old.body=b,false)));
 end loop;
 return out_rows;
end $$;

-- A reservation is never released on an uncertain result. Only the originating client
-- has a live editable proposal. Receiving clients keep a read-only projection.
create function public.nexo_history_claim(action_id uuid, origin_id text)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); claimed uuid;
begin
 if u is null then raise exception 'Unauthorized'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,431));
 if exists(select from public.nexo_mobile_ai_action_receipts r where r.user_id=u and r.id=action_id)
 or not exists(select from public.nexo_history h where h.user_id=u and h.kind='action' and h.id=action_id::text
    and h.body->>'status'='pending' and h.body->>'origin'=origin_id) then return false; end if;
 insert into public.nexo_history_claims(user_id,action_id) values(u,action_id) on conflict do nothing returning user_id into claimed;
 if claimed is null then return false; end if;
 update public.nexo_history set body=body||'{"status":"executing"}',rev=default,updated_at=clock_timestamp()
   where user_id=u and kind='action' and id=action_id::text;
 return true;
end $$;
revoke all on function public.nexo_history_write(jsonb),public.nexo_history_claim(uuid,text) from public,anon;
grant execute on function public.nexo_history_write(jsonb),public.nexo_history_claim(uuid,text) to authenticated;
