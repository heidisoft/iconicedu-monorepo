-- ADR-031 §5 step 5: retire the older audit logs.
--
-- Billing and live sessions now write audit_events from the API. This migration
-- points the database's own writers (profile history and the organization functions)
-- at audit_events, then drops the four older tables. Their history was copied into
-- audit_events, with the same ids, by 20261227070000_unified_audit_log.sql.

-- 1. Profile history: write the changed fields straight to audit_events ---------------

create or replace function public.record_profile_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous jsonb;
  current_data jsonb;
  row_data jsonb;
  actor uuid;
  v_org uuid;
  v_entity uuid;
  v_changed text[];
  v_before jsonb;
  v_after jsonb;
  v_subject uuid;
  v_ignored text[] := array['updated_at', 'updated_by', 'created_at', 'created_by'];
begin
  if tg_op <> 'INSERT' then previous := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then current_data := to_jsonb(new); end if;
  if previous is not distinct from current_data then return coalesce(new, old); end if;
  row_data := coalesce(current_data, previous);
  v_org := (row_data->>'org_id')::uuid;
  actor := coalesce(public.current_account_id_in_org(v_org), public.current_account_id());
  if actor is null and auth.role() = 'service_role' then
    actor := coalesce(
      nullif(current_setting('app.profile_actor_account_id', true), '')::uuid,
      (row_data->>'updated_by')::uuid,
      case when tg_op = 'INSERT' then (row_data->>'created_by')::uuid end);
  end if;

  -- Only the fields that changed, never the whole row.
  select coalesce(array_agg(key), '{}') into v_changed
    from (
      select key from jsonb_object_keys(coalesce(current_data, '{}'::jsonb)) key
      union
      select key from jsonb_object_keys(coalesce(previous, '{}'::jsonb)) key
    ) keys
   where key <> all (v_ignored)
     and (previous -> key) is distinct from (current_data -> key);
  if tg_op = 'UPDATE' and cardinality(v_changed) = 0 then
    return coalesce(new, old);
  end if;
  select jsonb_object_agg(key, previous -> key) into v_before
    from unnest(v_changed) key where previous ? key;
  select jsonb_object_agg(key, current_data -> key) into v_after
    from unnest(v_changed) key where current_data ? key;

  v_entity := coalesce((row_data->>'id')::uuid, (row_data->>'profile_id')::uuid);
  v_subject := public.audit_uuid(row_data->>'account_id');
  insert into public.audit_events (
    org_id, actor_account_id, action, target_type, target_id, subject_account_ids,
    before_values, after_values, details, source
  ) values (
    v_org, actor,
    case tg_op when 'INSERT' then 'profile.created'
               when 'DELETE' then 'profile.deleted'
               else 'profile.updated' end,
    tg_table_name, v_entity::text,
    case when v_subject is null then '{}'::uuid[] else array[v_subject] end,
    case when tg_op = 'INSERT' then null else v_before end,
    case when tg_op = 'DELETE' then null else v_after end,
    jsonb_build_object('table', tg_table_name, 'fields', to_jsonb(v_changed)),
    'database'
  );
  return coalesce(new, old);
end;
$$;

-- 2. Organization functions: the same bodies, writing audit_events --------------------

-- act_on_message_report: was 20261226210000_message_reports.sql
create or replace function public.act_on_message_report(
  p_report_id uuid,
  p_actor_profile_id uuid,
  p_action text,
  p_hours integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  rep public.message_reports;
  v_actor_account uuid;
  v_subject_account uuid;
  v_ends timestamptz;
  v_outcome text;
  v_ids uuid[];
  v_audit text;
  v_details jsonb;
begin
  -- Every open report of the message is locked in one order, so two people closing
  -- different reports of it can't block each other.
  perform 1 from public.message_reports
    where message_id = (select message_id from public.message_reports where id = p_report_id)
    order by id for update;
  select * into rep from public.message_reports where id = p_report_id for update;
  if rep.id is null then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  if rep.status <> 'open' then
    raise exception 'This report is already closed' using errcode = 'P0001';
  end if;
  select account_id into v_actor_account from public.profiles where id = p_actor_profile_id;
  select account_id into v_subject_account from public.profiles where id = rep.subject_profile_id;
  -- Never the reason: people who read the audit log may not handle confidential reports.
  v_details := jsonb_build_object('reportId', rep.id);

  if p_action = 'remove' then
    update public.messages
       set deleted_at = now(), deleted_by = p_actor_profile_id,
           updated_at = now(), updated_by = p_actor_profile_id
     where id = rep.message_id and deleted_at is null;
    if not found then
      raise exception 'This message is already deleted' using errcode = 'P0001';
    end if;
    -- Its words were copied into notifications too.
    update public.activity_events
       set deleted_at = now(), deleted_by = p_actor_profile_id
     where org_id = rep.org_id and deleted_at is null
       and object_ref @> jsonb_build_object('kind', 'message', 'id', rep.message_id);
    update public.activity_feed_items i
       set deleted_at = now(), deleted_by = p_actor_profile_id
      from public.activity_events e
     where e.org_id = rep.org_id
       and e.object_ref @> jsonb_build_object('kind', 'message', 'id', rep.message_id)
       and i.org_id = rep.org_id and i.source_event_id = e.id and i.deleted_at is null;
    insert into public.message_report_events (report_id, actor_profile_id, kind)
    values (rep.id, p_actor_profile_id, 'message_removed');
    insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
    values ('database', rep.org_id, v_actor_account, 'message.moderated', 'message', rep.message_id::text,
            v_details || jsonb_build_object('channelId', rep.channel_id,
                                            'senderProfileId', rep.subject_profile_id));
    return;
  end if;

  if p_action in ('pause', 'suspend') then
    if v_subject_account is null then
      raise exception 'This person no longer has an account' using errcode = 'P0001';
    end if;
    if p_action = 'pause' then
      if p_hours is null or p_hours not between 1 and 720 then
        raise exception 'Choose how long to pause posting' using errcode = 'P0001';
      end if;
      update public.posting_restrictions
         set lifted_at = now(), lifted_by_profile_id = p_actor_profile_id
       where org_id = rep.org_id and account_id = v_subject_account
         and lifted_at is null and ends_at > now();
      v_ends := now() + make_interval(hours => p_hours);
      insert into public.posting_restrictions
        (org_id, account_id, report_id, ends_at, created_by_profile_id)
      values (rep.org_id, v_subject_account, rep.id, v_ends, p_actor_profile_id);
      v_audit := 'member.posting_paused';
      v_details := v_details || jsonb_build_object('hours', p_hours, 'endsAt', v_ends);
    else
      update public.accounts set status = 'suspended', updated_at = now()
       where id = v_subject_account and org_id = rep.org_id and status = 'active';
      if not found then
        raise exception 'This account is not active' using errcode = 'P0001';
      end if;
      v_audit := 'member.suspended';
    end if;
    insert into public.message_report_events (report_id, actor_profile_id, kind, details)
    values (rep.id, p_actor_profile_id,
            case p_action when 'pause' then 'posting_paused' else 'account_suspended' end,
            case p_action when 'pause'
              then jsonb_build_object('hours', p_hours, 'endsAt', v_ends)
              else '{}'::jsonb end);
    insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
    values ('database', rep.org_id, v_actor_account, v_audit, 'account', v_subject_account::text, v_details);
    return;
  end if;

  if p_action = 'close' then
    select array_agg(id) into v_ids from public.message_reports
     where status = 'open' and is_confidential = rep.is_confidential
       and (id = rep.id or message_id = rep.message_id);
    v_outcome := case when exists (
      select 1 from public.message_report_events
       where report_id = any(v_ids)
         and kind in ('message_removed', 'posting_paused', 'account_suspended')
    ) then 'actioned' else 'dismissed' end;
    update public.message_reports
       set status = 'closed', outcome = v_outcome, closed_at = now(),
           closed_by_profile_id = p_actor_profile_id
     where id = any(v_ids);
    insert into public.message_report_events (report_id, actor_profile_id, kind, details)
    select id, p_actor_profile_id, 'closed', jsonb_build_object('outcome', v_outcome)
      from unnest(v_ids) id;
    insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
    values ('database', rep.org_id, v_actor_account, 'message_report.closed', 'message_report', rep.id::text,
            v_details || jsonb_build_object('outcome', v_outcome, 'reports', cardinality(v_ids)));
    return;
  end if;

  raise exception 'Unknown action' using errcode = '22023';
end;
$$;

-- lift_member_restriction: was 20261226210000_message_reports.sql
create or replace function public.lift_member_restriction(
  p_org_id uuid,
  p_account_id uuid,
  p_actor_profile_id uuid,
  p_kind text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_audit text;
begin
  if p_kind = 'pause' then
    update public.posting_restrictions
       set lifted_at = now(), lifted_by_profile_id = p_actor_profile_id
     where org_id = p_org_id and account_id = p_account_id
       and lifted_at is null and ends_at > now();
    v_audit := 'member.posting_resumed';
  elsif p_kind = 'suspension' then
    update public.accounts set status = 'active', updated_at = now()
     where id = p_account_id and org_id = p_org_id and status = 'suspended'
       and deleted_at is null;
    v_audit := 'member.unsuspended';
  else
    raise exception 'Unknown restriction' using errcode = '22023';
  end if;
  if not found then
    return false;
  end if;
  insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id)
  values ('database', p_org_id, (select account_id from public.profiles where id = p_actor_profile_id),
          v_audit, 'account', p_account_id::text);
  return true;
end;
$$;

-- approve_held_post: was 20261226230000_community_channels.sql
create or replace function public.approve_held_post(
  p_org_id uuid,
  p_post_id uuid,
  p_actor_profile_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  post public.held_posts%rowtype;
  parent public.messages%rowtype;
  v_auth_user uuid;
  v_actor_account uuid;
  v_access jsonb;
  v_thread uuid;
begin
  select * into post from public.held_posts
   where id = p_post_id and org_id = p_org_id for update;
  if not found then
    raise exception 'Post not found' using errcode = 'P0002';
  end if;
  if post.status <> 'pending' then
    raise exception 'Someone has already decided this post' using errcode = 'P0001';
  end if;
  select account_id into v_actor_account from public.profiles
   where id = p_actor_profile_id and org_id = p_org_id;
  select a.auth_user_id into v_auth_user
    from public.profiles p join public.accounts a on a.id = p.account_id
   where p.id = post.author_profile_id and p.deleted_at is null;
  v_access := public.resolve_conversation_access(
    p_org_id, post.channel_id, v_auth_user, post.author_profile_id);
  if not coalesce((v_access ->> case when post.thread_parent_id is null
                                     then 'canPost' else 'canReply' end)::boolean, false) then
    raise exception 'This person can’t post in this channel any more' using errcode = 'P0001';
  end if;

  if post.thread_parent_id is not null then
    select * into parent from public.messages
     where id = post.thread_parent_id and channel_id = post.channel_id and deleted_at is null
       for update;
    if not found then
      raise exception 'The message this replies to has been deleted' using errcode = 'P0001';
    end if;
    v_thread := parent.thread_id;
    if v_thread is null then
      insert into public.threads (org_id, channel_id, parent_message_id, snippet, author_id,
                                  author_name, message_count, last_reply_at, created_by, updated_by)
      select p_org_id, post.channel_id, parent.id,
             left(coalesce((select payload ->> 'text' from public.message_text
                             where message_id = parent.id), parent.type::text), 140),
             parent.sender_profile_id, p.display_name, 1, now(),
             post.author_profile_id, post.author_profile_id
        from public.profiles p where p.id = parent.sender_profile_id
      returning id into v_thread;
      update public.messages set thread_id = v_thread where id = parent.id;
    else
      update public.threads
         set message_count = coalesce(message_count, 0) + 1, last_reply_at = now(),
             updated_at = now(), updated_by = post.author_profile_id
       where id = v_thread;
    end if;
    insert into public.thread_participants (org_id, thread_id, profile_id, created_by, updated_by)
    select p_org_id, v_thread, person, post.author_profile_id, post.author_profile_id
      from unnest(array[parent.sender_profile_id, post.author_profile_id]) person
     group by person
    on conflict (org_id, thread_id, profile_id) do nothing;
  end if;

  insert into public.messages (id, org_id, channel_id, sender_profile_id, type, visibility_type,
                               thread_id, thread_parent_id, created_by, updated_by)
  values (post.id, p_org_id, post.channel_id, post.author_profile_id, 'text', 'all',
          v_thread, post.thread_parent_id, post.author_profile_id, post.author_profile_id);
  insert into public.message_text (message_id, org_id, payload, created_by, updated_by)
  values (post.id, p_org_id,
          jsonb_build_object('text', post.content)
            || case when post.mentions = '[]'::jsonb then '{}'::jsonb
                    else jsonb_build_object('mentions', post.mentions) end,
          post.author_profile_id, post.author_profile_id);

  -- The message holds the words now.
  update public.held_posts
     set status = 'approved', content = null, mentions = '[]'::jsonb,
         decided_by_profile_id = p_actor_profile_id, decided_at = now()
   where id = post.id;
  insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
  values ('database', p_org_id, v_actor_account, 'community.post_approved', 'message', post.id::text,
          jsonb_build_object('channelId', post.channel_id,
                             'authorProfileId', post.author_profile_id));
end;
$$;

-- save_staff_assignments: was 20261227000000_staff_assignments.sql
create or replace function public.save_staff_assignments(
  p_org_id uuid,
  p_family_id uuid,
  p_learning_space_id uuid,
  p_lead uuid,
  p_team uuid[],
  p_expected uuid[],
  p_actor_account_id uuid
)
returns table (assignment_id uuid, staff_profile_id uuid, role text, target_name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_name text;
  v_current uuid[];
  v_expected uuid[];
  v_before jsonb;
  v_after jsonb;
  v_person record;
begin
  if num_nonnulls(p_family_id, p_learning_space_id) <> 1 then
    raise exception 'Choose one family or classroom' using errcode = 'P0001';
  end if;
  -- Holding the target makes two saves take turns, also when it has nobody yet.
  if p_family_id is not null then
    select f.display_name into v_name from public.families f
     where f.id = p_family_id and f.org_id = p_org_id and f.deleted_at is null
       for no key update;
  else
    select l.title into v_name from public.learning_spaces l
     where l.id = p_learning_space_id and l.org_id = p_org_id and l.deleted_at is null
       for no key update;
  end if;
  if not found then
    raise exception 'Family or classroom not found' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(s.id order by s.id), '{}'),
         coalesce(jsonb_agg(jsonb_build_object('profileId', s.staff_profile_id, 'role', s.role)
                            order by s.role <> 'lead', s.created_at, s.id), '[]')
    into v_current, v_before
    from public.staff_assignments s
   where s.org_id = p_org_id and s.ended_at is null
     and (s.family_id = p_family_id or s.learning_space_id = p_learning_space_id);
  select coalesce(array_agg(distinct e order by e), '{}') into v_expected
    from unnest(p_expected) e;
  if v_current <> v_expected then
    raise exception 'Someone else changed these staff. Reload to see who is assigned now.'
      using errcode = 'PT409';
  end if;

  update public.staff_assignments s
     set ended_at = now(), ended_by = p_actor_account_id
   where s.id = any(v_current)
     and not coalesce(
       (s.role = 'lead' and s.staff_profile_id = p_lead)
       or (s.role = 'team' and s.staff_profile_id = any(p_team)), false);

  for v_person in
    select w.profile_id, w.part
      from (
        select p_lead as profile_id, 'lead' as part, 0::bigint as place
        union all
        select t.profile_id, 'team', t.place
          from unnest(p_team) with ordinality as t(profile_id, place)
      ) w
     where w.profile_id is not null
       and not exists (
         select 1 from public.staff_assignments s
          where s.id = any(v_current) and s.ended_at is null
            and s.staff_profile_id = w.profile_id and s.role = w.part
       )
     order by w.place
  loop
    -- Someone already assigned may stay while suspended, but gets no new part.
    if not public.is_active_org_staff(p_org_id, v_person.profile_id) then
      raise exception 'Only active owners, admins and staff can be assigned'
        using errcode = 'P0001';
    end if;
    insert into public.staff_assignments as added
      (org_id, staff_profile_id, role, family_id, learning_space_id, created_at, created_by)
    values
      (p_org_id, v_person.profile_id, v_person.part, p_family_id, p_learning_space_id,
       -- Not now(): the team keeps the order it was given in.
       clock_timestamp(), p_actor_account_id)
    returning added.id into assignment_id;
    staff_profile_id := v_person.profile_id;
    role := v_person.part;
    target_name := v_name;
    return next;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('profileId', s.staff_profile_id, 'role', s.role)
                            order by s.role <> 'lead', s.created_at, s.id), '[]')
    into v_after
    from public.staff_assignments s
   where s.org_id = p_org_id and s.ended_at is null
     and (s.family_id = p_family_id or s.learning_space_id = p_learning_space_id);
  if v_after is distinct from v_before then
    insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
    values ('database',
      p_org_id, p_actor_account_id, 'staff_assignments.updated',
      case when p_family_id is not null then 'family' else 'learning_space' end,
      coalesce(p_family_id, p_learning_space_id)::text,
      jsonb_build_object('name', v_name, 'before', v_before, 'after', v_after)
    );
  end if;
end;
$$;

-- add_staff_away_period: was 20261227030000_staff_cover_and_handover.sql
create or replace function public.add_staff_away_period(
  p_org_id uuid,
  p_account_id uuid,
  p_starts_on date,
  p_ends_on date,
  p_actor_account_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile record;
  v_zone text;
  v_starts timestamptz;
  v_ends timestamptz;
  v_id uuid;
begin
  select p.id, p.timezone, p.display_name into v_profile
    from public.profiles p
   where p.org_id = p_org_id and p.account_id = p_account_id
     and public.is_active_org_staff(p_org_id, p.id)
   order by p.kind <> 'staff', p.created_at
   limit 1;
  if not found then
    raise exception 'Staff member not found' using errcode = 'P0002';
  end if;
  if p_ends_on < p_starts_on then
    raise exception 'The last day can''t be before the first' using errcode = 'P0001';
  end if;
  if p_ends_on - p_starts_on > 366 then
    raise exception 'Someone can be away for up to a year at a time' using errcode = 'P0001';
  end if;
  select z.name into v_zone from pg_timezone_names z where z.name = v_profile.timezone;
  v_zone := coalesce(v_zone, 'UTC');
  v_starts := p_starts_on::timestamp at time zone v_zone;
  v_ends := (p_ends_on + 1)::timestamp at time zone v_zone;
  if v_ends <= now() then
    raise exception 'Choose a last day that hasn''t passed' using errcode = 'P0001';
  end if;
  insert into public.staff_away_periods
    (org_id, account_id, starts_on, ends_on, starts_at, ends_at, created_by)
  values (p_org_id, p_account_id, p_starts_on, p_ends_on, v_starts, v_ends, p_actor_account_id)
  returning id into v_id;
  insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
  values ('database', p_org_id, p_actor_account_id, 'staff_away.added', 'account', p_account_id::text,
          jsonb_build_object('name', v_profile.display_name, 'from', p_starts_on, 'to', p_ends_on));
  return v_id;
end;
$$;

-- remove_staff_away_period: was 20261227030000_staff_cover_and_handover.sql
create or replace function public.remove_staff_away_period(
  p_org_id uuid,
  p_period_id uuid,
  p_actor_account_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gone public.staff_away_periods;
begin
  delete from public.staff_away_periods
   where id = p_period_id and org_id = p_org_id
  returning * into v_gone;
  if v_gone.id is null then
    return false;
  end if;
  insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
  values ('database', p_org_id, p_actor_account_id, 'staff_away.removed', 'account', v_gone.account_id::text,
          jsonb_build_object(
            'name', (select p.display_name from public.profiles p
                      where p.org_id = p_org_id and p.account_id = v_gone.account_id
                      order by p.kind <> 'staff', p.created_at limit 1),
            'from', v_gone.starts_on, 'to', v_gone.ends_on));
  return true;
end;
$$;

-- hand_over_staff_work: was 20261227030000_staff_cover_and_handover.sql
create or replace function public.hand_over_staff_work(
  p_org_id uuid,
  p_from_account_id uuid,
  p_to_profile_id uuid,
  p_assignment_ids uuid[],
  p_request_ids uuid[],
  p_actor_account_id uuid,
  p_actor_profile_id uuid
)
returns table (families integer, classrooms integer, requests integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from uuid[];
  v_from_name text;
  v_to record;
  v_moved record;
  v_request record;
  v_held text;
begin
  select array_agg(p.id),
         (array_agg(p.display_name order by p.kind <> 'staff', p.created_at))[1]
    into v_from, v_from_name
    from public.profiles p
   where p.org_id = p_org_id and p.account_id = p_from_account_id;
  if v_from is null then
    raise exception 'Person not found' using errcode = 'P0002';
  end if;
  select p.display_name, a.id as account_id, a.auth_user_id into v_to
    from public.profiles p join public.accounts a on a.id = p.account_id
   where p.id = p_to_profile_id and p.org_id = p_org_id;
  if not found or not public.is_active_org_staff(p_org_id, p_to_profile_id) then
    raise exception 'Only active owners, admins and staff can be assigned' using errcode = 'P0001';
  end if;
  if v_to.account_id = p_from_account_id then
    raise exception 'Choose someone else to take this over' using errcode = 'P0001';
  end if;
  families := 0;
  classrooms := 0;
  requests := 0;

  -- The same locks as save_staff_assignments(), in one order, so the two take turns.
  perform 1 from public.families f
    where f.org_id = p_org_id and f.id in (
      select s.family_id from public.staff_assignments s where s.id = any(p_assignment_ids))
    order by f.id for no key update;
  perform 1 from public.learning_spaces l
    where l.org_id = p_org_id and l.id in (
      select s.learning_space_id from public.staff_assignments s where s.id = any(p_assignment_ids))
    order by l.id for no key update;
  if (select count(*) from public.staff_assignments s
       where s.id = any(p_assignment_ids) and s.org_id = p_org_id
         and s.staff_profile_id = any(v_from) and s.ended_at is null)
     <> (select count(distinct i) from unnest(p_assignment_ids) i) then
    raise exception 'What they look after has changed. Reload to see it now.' using errcode = 'PT409';
  end if;

  for v_moved in
    select s.* from public.staff_assignments s
     where s.id = any(p_assignment_ids)
     order by s.role <> 'lead', s.created_at, s.id
  loop
    select s.role into v_held from public.staff_assignments s
     where s.staff_profile_id = p_to_profile_id and s.ended_at is null
       and (s.family_id = v_moved.family_id or s.learning_space_id = v_moved.learning_space_id);
    -- Someone on the team who becomes the lead leaves the team.
    update public.staff_assignments s set ended_at = now(), ended_by = p_actor_account_id
     where s.id = v_moved.id
        or (v_moved.role = 'lead' and s.staff_profile_id = p_to_profile_id and s.ended_at is null
            and (s.family_id = v_moved.family_id or s.learning_space_id = v_moved.learning_space_id));
    if v_moved.role = 'lead' or v_held is null then
      insert into public.staff_assignments
        (org_id, staff_profile_id, role, family_id, learning_space_id, created_at, created_by)
      values (p_org_id, p_to_profile_id, v_moved.role, v_moved.family_id,
              v_moved.learning_space_id, clock_timestamp(), p_actor_account_id);
    end if;
    if v_moved.family_id is not null then
      families := families + 1;
    else
      classrooms := classrooms + 1;
    end if;
  end loop;

  if cardinality(p_request_ids) > 0 then
    if not public.has_org_permission_for_user(p_org_id, v_to.auth_user_id, 'support.answer') then
      raise exception '% can''t answer support questions, so can''t take over open requests',
        v_to.display_name using errcode = 'P0001';
    end if;
    for v_request in
      select r.* from public.support_requests r
       where r.id = any(p_request_ids) and r.org_id = p_org_id
         and r.assignee_profile_id = any(v_from) and r.status <> 'resolved'
       order by r.id for update
    loop
      if v_request.category = 'confidential'
         and not public.has_org_permission_for_user(p_org_id, v_to.auth_user_id, 'support.confidential') then
        raise exception '% can''t handle confidential requests', v_to.display_name
          using errcode = 'P0001';
      end if;
      update public.support_requests
         set assignee_profile_id = p_to_profile_id, updated_at = now()
       where id = v_request.id;
      insert into public.support_request_events
        (org_id, request_id, actor_profile_id, kind, from_value, to_value)
      values (p_org_id, v_request.id, p_actor_profile_id, 'assigned',
              v_request.assignee_profile_id::text, p_to_profile_id::text);
      requests := requests + 1;
    end loop;
    if requests <> (select count(distinct i) from unnest(p_request_ids) i) then
      raise exception 'Their open requests have changed. Reload to see them now.'
        using errcode = 'PT409';
    end if;
  end if;

  insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
  values ('database', p_org_id, p_actor_account_id, 'staff_assignments.handed_over', 'account',
          p_from_account_id::text,
          jsonb_build_object('fromName', v_from_name, 'toName', v_to.display_name,
                             'toProfileId', p_to_profile_id, 'families', families,
                             'classrooms', classrooms, 'requests', requests));
  return next;
end;
$$;

-- set_family_contact_rule: was 20261227040000_family_contacts.sql
create or replace function public.set_family_contact_rule(
  p_org_id uuid,
  p_family_id uuid,
  p_learning_space_id uuid,
  p_rule text,
  p_actor_account_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_before text;
begin
  if num_nonnulls(p_family_id, p_learning_space_id) <> 1 then
    raise exception 'Choose one family or classroom' using errcode = 'P0001';
  end if;
  -- Locked, so two saves take turns and the audit log is right about what came before.
  if p_family_id is not null then
    select f.display_name into v_name from public.families f
     where f.id = p_family_id and f.org_id = p_org_id and f.deleted_at is null
       for no key update;
  else
    select l.title into v_name from public.learning_spaces l
     where l.id = p_learning_space_id and l.org_id = p_org_id and l.deleted_at is null
       for no key update;
  end if;
  if not found then
    raise exception 'Family or classroom not found' using errcode = 'P0002';
  end if;
  select r.rule into v_before from public.family_contact_rules r
   where r.family_id = p_family_id or r.learning_space_id = p_learning_space_id;
  if v_before is not distinct from p_rule then
    return;
  end if;
  delete from public.family_contact_rules r
   where r.family_id = p_family_id or r.learning_space_id = p_learning_space_id;
  if p_rule is not null then
    insert into public.family_contact_rules (org_id, family_id, learning_space_id, rule, updated_by)
    values (p_org_id, p_family_id, p_learning_space_id, p_rule, p_actor_account_id);
  end if;
  insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
  values ('database', p_org_id, p_actor_account_id, 'family_contact.updated',
          case when p_family_id is not null then 'family' else 'classroom' end,
          coalesce(p_family_id, p_learning_space_id)::text,
          jsonb_build_object('name', v_name, 'before', v_before, 'after', p_rule));
end;
$$;

-- set_default_family_lead: was 20261227050000_new_family_leads.sql
create or replace function public.set_default_family_lead(
  p_org_id uuid, p_staff_profile_id uuid, p_actor_account_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_before uuid;
begin
  -- Two saves take turns, also when nobody was chosen yet.
  perform 1 from public.orgs where id = p_org_id for no key update;
  select d.staff_profile_id into v_before from public.default_family_leads d where d.org_id = p_org_id;
  if v_before is not distinct from p_staff_profile_id then
    return;
  end if;
  if p_staff_profile_id is null then
    delete from public.default_family_leads where org_id = p_org_id;
  else
    if not public.is_active_org_staff(p_org_id, p_staff_profile_id) then
      raise exception 'Only active owners, admins and staff can be assigned' using errcode = 'P0001';
    end if;
    insert into public.default_family_leads (org_id, staff_profile_id, chosen_by)
    values (p_org_id, p_staff_profile_id, p_actor_account_id)
    on conflict (org_id) do update
      set staff_profile_id = excluded.staff_profile_id, chosen_at = now(),
          chosen_by = excluded.chosen_by;
  end if;
  insert into public.audit_events (source, org_id, actor_account_id, action, target_type, target_id, details)
  values ('database',
    p_org_id, p_actor_account_id, 'staff_assignments.default_lead', 'organization', p_org_id::text,
    jsonb_build_object(
      'beforeProfileId', v_before, 'profileId', p_staff_profile_id,
      'name', (select p.display_name from public.profiles p where p.id = p_staff_profile_id))
  );
end;
$$;

-- assign_default_family_lead: was 20261227050000_new_family_leads.sql
create or replace function public.assign_default_family_lead(p_org_id uuid, p_family_id uuid)
returns table (assignment_id uuid, staff_profile_id uuid, target_name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_family record;
  v_lead uuid;
begin
  -- The same lock as save_staff_assignments(), so the two take turns.
  select f.display_name, f.created_at into v_family from public.families f
   where f.id = p_family_id and f.org_id = p_org_id and f.deleted_at is null
     for no key update;
  if not found then
    return;
  end if;
  select d.staff_profile_id into v_lead from public.default_family_leads d
   where d.org_id = p_org_id and d.chosen_at <= v_family.created_at;
  if v_lead is null or not public.is_active_org_staff(p_org_id, v_lead)
     or exists (select 1 from public.staff_assignments s where s.family_id = p_family_id) then
    return;
  end if;
  insert into public.staff_assignments as added (org_id, staff_profile_id, role, family_id)
  values (p_org_id, v_lead, 'lead', p_family_id)
  returning added.id into assignment_id;
  insert into public.audit_events (source, org_id, action, target_type, target_id, details)
  values ('database',
    p_org_id, 'staff_assignments.updated', 'family', p_family_id::text,
    jsonb_build_object(
      'name', v_family.display_name, 'automatic', true, 'before', '[]'::jsonb,
      'after', jsonb_build_array(jsonb_build_object('profileId', v_lead, 'role', 'lead')))
  );
  staff_profile_id := v_lead;
  target_name := v_family.display_name;
  return next;
end;
$$;

-- 3. Stop copying, then drop the older logs -------------------------------------------

drop trigger if exists org_audit_events_copy on public.org_audit_events;
drop trigger if exists billing_audit_events_copy on public.billing_audit_events;
drop trigger if exists profile_change_events_copy on public.profile_change_events;
drop trigger if exists channel_live_session_audit_events_copy on public.channel_live_session_audit_events;
drop function if exists public.copy_to_audit_events();
drop function if exists public.audit_from_org_event(public.org_audit_events);
drop function if exists public.audit_from_billing_event(public.billing_audit_events);
drop function if exists public.audit_from_profile_change(public.profile_change_events);
drop function if exists public.audit_from_live_session_event(public.channel_live_session_audit_events);

drop table public.org_audit_events;
drop table public.billing_audit_events;
drop table public.profile_change_events;
drop table public.channel_live_session_audit_events;

-- Kept: declare_legacy_audit_action, which prepare_audit_event uses for billing
-- actions built at run time.
comment on function public.declare_legacy_audit_action(text, text) is
  'ADR-031: declares an action on first use, hidden from its subjects. Used for billing actions built at run time.';
