-- Decisions belong to a user's existing alert profile. The client never writes a
-- replacement profile or a board to manage an alert. Retain the current RLS policy.
alter table public.nexo_reports drop constraint nexo_reports_kind_check;
alter table public.nexo_reports add constraint nexo_reports_kind_check
  check (kind in ('report','rules','action','request','alert'));

-- Serialize the Desktop snapshot with acknowledgements inserted since its last
-- pull. The existing report RPC performs the profile validation and persistence.
create function public.nexo_rules_put_if_current(payload jsonb, alert_cursor bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if u is null or alert_cursor is null or alert_cursor<0 then raise exception 'Unauthorized'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,432));
 if exists(select from public.nexo_reports where user_id=u and kind='alert' and rev>alert_cursor)
   then return false; end if;
 return public.nexo_report_put('rules','desktop',payload);
end $$;

-- One receipt per (owner, key). The id is stable even for long commitment keys.
-- expected_decision_id is the most recent effective decision displayed by Mobile.
-- An idempotent replay returns the original server time, including snooze expiry.
create function public.nexo_alert_apply(expected_owner uuid, alert_key text,
  expected_decision_id uuid, decision_id uuid, desired_state text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid(); rid text:=encode(sha256(convert_to(alert_key,'UTF8')),'hex');
 meta jsonb; base uuid; current_id uuid; current_state text;
 prior public.nexo_reports; ack public.nexo_reports; stamp timestamptz; receipt jsonb;
begin
 if u is null or u is distinct from expected_owner then raise exception 'Unauthorized'; end if;
 if coalesce(length(alert_key),0)=0 or expected_decision_id is null or decision_id is null
   or expected_decision_id=decision_id or desired_state is null
   or desired_state not in ('reviewed','snoozed','dismissed') then raise exception 'Invalid alert'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,432));
 select cell->1 into meta from public.nexo_reports r
   cross join lateral jsonb_array_elements(r.body->'states') cell
   where r.user_id=u and r.kind='rules' and r.id='desktop' and cell->>0=alert_key;
 base:=(meta->>'decisionId')::uuid;
 if base is null or coalesce(meta->>'state','') not in ('pending','reviewed','snoozed','dismissed')
   then raise exception 'Stale alert'; end if;
 select * into prior from public.nexo_reports where user_id=u and kind='alert' and id=rid;
 current_id:=base; current_state:=meta->>'state';
 if prior.body->>'baseDecisionId'=base::text then
   current_id:=(prior.body->>'decisionId')::uuid;
   current_state:=prior.body->>'state';
 end if;
 if prior.body->>'decisionId'=decision_id::text and current_id=decision_id
     and prior.body->>'state'=desired_state then
   return jsonb_build_object('id',rid,'kind','alert','rev',prior.rev,'body',prior.body);
 end if;
 if current_id is distinct from expected_decision_id or decision_id=base
    or (current_state=desired_state and desired_state<>'snoozed')
   then raise exception 'Stale alert'; end if;
 stamp:=clock_timestamp();
 receipt:=jsonb_build_object('key',alert_key,'state',desired_state,
   'updatedAt',to_char(stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'snoozedUntil',case when desired_state='snoozed' then
     to_char((stamp+interval '24 hours') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') else '' end,
   'baseDecisionId',base,'decisionId',decision_id);
 insert into public.nexo_reports(user_id,kind,id,body,updated_at) values(u,'alert',rid,receipt,stamp)
 on conflict(user_id,kind,id) do update set body=excluded.body,rev=default,updated_at=excluded.updated_at
 returning * into ack;
 return jsonb_build_object('id',rid,'kind','alert','rev',ack.rev,'body',ack.body);
end $$;
revoke all on function public.nexo_rules_put_if_current(jsonb,bigint),
 public.nexo_alert_apply(uuid,text,uuid,uuid,text) from public,anon;
grant execute on function public.nexo_rules_put_if_current(jsonb,bigint),
 public.nexo_alert_apply(uuid,text,uuid,uuid,text) to authenticated;
