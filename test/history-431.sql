begin;
-- Always execute in a transaction. Test IDs and writes never survive this file.
select set_config('request.jwt.claim.sub',(select user_id::text from public.nexo_workspaces limit 1),true) is not null as scoped;
set local role authenticated;
do $$
declare root text:=gen_random_uuid()::text; a uuid:=gen_random_uuid(); b jsonb; ack jsonb; rev1 bigint;
begin
 if has_function_privilege('anon','public.nexo_history_write(jsonb)','execute') or has_table_privilege('authenticated','public.nexo_history','update') then raise exception 'acl'; end if;
 b:=jsonb_build_array(jsonb_build_object('kind','thread','id',root,'body','{"title":"isolated"}'::jsonb));
 ack:=public.nexo_history_write(b); rev1:=(ack->0->>'rev')::bigint;
 if public.nexo_history_write(b)<>ack then raise exception 'retry'; end if;
 if (public.nexo_history_write(jsonb_set(b,'{0,body,title}','"conflict"'))->0->>'ok')::boolean then raise exception 'stale write'; end if;
 if not (public.nexo_history_write(jsonb_set(jsonb_set(b,'{0,body,title}','"edited"'),'{0,base}',to_jsonb(rev1)))->0->>'ok')::boolean then raise exception 'edit'; end if;
 perform public.nexo_history_write(jsonb_build_array(jsonb_build_object('kind','action','id',a,'parent',root,'body','{"status":"pending","origin":"test"}'::jsonb)));
 if public.nexo_history_claim(a,'wrong') then raise exception 'origin'; end if;
 if not public.nexo_history_claim(a,'test') then raise exception 'claim'; end if;
 if public.nexo_history_claim(a,'test') then raise exception 'duplicate'; end if;
 begin
  perform public.nexo_history_write(jsonb_build_array(jsonb_build_object('kind','meeting','id',root,'body','{"filePath":"blocked"}'::jsonb)));
  raise exception 'accepted path';
 exception when others then if sqlerrm<>'Invalid history record' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 if exists(select from public.nexo_history where id=root) then raise exception 'rls'; end if;
 begin
  perform public.nexo_history_write(jsonb_build_array(jsonb_build_object('kind','action','id',gen_random_uuid(),'parent',root,'body','{"status":"pending"}'::jsonb)));
  raise exception 'foreign parent';
 exception when others then if sqlerrm<>'Invalid owner or parent' then raise; end if; end;
end $$;
rollback;
