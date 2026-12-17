-- Explicit JSON type for PL/pgSQL lint. Reject malformed data before it can block a client cursor.
create or replace function public.nexo_history_write(batch jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); item jsonb; k text; key_id text; p text; b jsonb;
 old public.nexo_history; out_rows jsonb:='[]'::jsonb; expected bigint; parent_kind text;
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
  if k='thread' and b ? 'createdAt' and (b->>'createdAt')::timestamptz is null then raise exception 'Invalid time'; end if;
  if k='message' and exists(select from jsonb_array_elements(b->'references') f
     where jsonb_typeof(f)<>'object' or coalesce(length(f->>'id'),0) not between 1 and 512)
     then raise exception 'Invalid reference'; end if;
  if k='action' and b ? 'executions' and jsonb_typeof(b->'executions')<>'array' then raise exception 'Invalid action history'; end if;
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
