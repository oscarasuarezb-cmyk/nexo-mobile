-- Only synthetic rows; rollback includes the board fixture.
begin;
select set_config('request.jwt.claim.sub',(select user_id::text from public.nexo_workspaces limit 1),true) is not null as scoped;
select set_config('nexo.test_board',gen_random_uuid()::text,true) is not null as isolated;
insert into public.nexo_shared_boards(id,title,owner_id,updated_by,version,snapshot)
values(current_setting('nexo.test_board'),'test',auth.uid(),auth.uid(),1,jsonb_build_object('rootPageId',current_setting('nexo.test_board'),'boardCards',jsonb_build_array(jsonb_build_object('id','fixture','pageId',current_setting('nexo.test_board'),'priority','Alta','updatedAt','test'))));
insert into public.nexo_board_members(board_id,user_id,role) values(current_setting('nexo.test_board'),auth.uid(),'owner') on conflict do nothing;
set local role authenticated;
do $$
declare b text:=current_setting('nexo.test_board'); rid text:=gen_random_uuid()::text; act uuid:=gen_random_uuid(); alt uuid:=gen_random_uuid(); cancel_id uuid:=gen_random_uuid(); item jsonb; r jsonb; u uuid:=auth.uid(); a jsonb; v bigint;
begin
 if has_table_privilege('authenticated','public.nexo_reports','update') or has_function_privilege('anon','public.nexo_report_put(text,text,jsonb)','execute') then raise exception 'acl';end if;
 if not public.nexo_report_put('request',rid,'{}') or public.nexo_report_put('request',rid,'{}') then raise exception 'request';end if;
 item:=jsonb_build_object('taskId','fixture','boardId',b,'field','priority','updatedAt','test','version',1);
 r:=jsonb_build_object('id',rid,'name','Demo','createdAt',now(),'indicators','{}'::jsonb,'actions',jsonb_build_array(item||jsonb_build_object('id',act),item||jsonb_build_object('id',alt),item||jsonb_build_object('id',cancel_id)),
 'snapshot',jsonb_build_object('tasks',jsonb_build_array(jsonb_build_object('id','fixture','pageId',b)),'groups','{}'::jsonb,'indicators','{}'::jsonb));
 if not public.nexo_report_put('report',rid,r) or not public.nexo_report_put('report',rid,r) or public.nexo_report_put('report',rid,r||'{"name":"changed"}'::jsonb) then raise exception 'immutable';end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 if exists(select from public.nexo_reports where id=rid) then raise exception 'owner';end if;
 begin
 perform public.nexo_report_decide(rid,act,'executed','Baja');raise exception 'cross account';
 exception when others then if sqlerrm<>'Unknown action' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',u::text,true);
 begin
 perform public.nexo_report_decide(rid,act,'executed','invalid');raise exception 'invalid';
 exception when others then if sqlerrm<>'Invalid or stale task' then raise;end if;end;
 a:=public.nexo_report_decide(rid,cancel_id,'cancelled','');
 if public.nexo_report_decide(rid,cancel_id,'executed','Baja')<>a then raise exception 'cancel';end if;
 a:=public.nexo_report_decide(rid,act,'executed','Media');
 if public.nexo_report_decide(rid,act,'executed','Baja')<>a then raise exception 'repeat';end if;
 if not exists(select from public.nexo_shared_boards where id=b and version=2 and snapshot#>>'{boardCards,0,priority}'='Media') then raise exception 'wrong update'; end if;
 begin
 perform public.nexo_report_decide(rid,alt,'executed','Baja');raise exception 'overwritten';
 exception when others then if sqlerrm<>'Stale task' then raise;end if;end;
end $$;
rollback;
