-- Anyone can report a message they can read, and staff can act on it (ADR-028 §5, §10).
--
-- * message_reports keeps a copy of the message and those around it, so editing or deleting
--   it afterwards changes nothing. Only the API reads it.
-- * A child-safety report, or one about a confidential support request, is confidential:
--   only holders of support.confidential handle it.
-- * act_on_message_report() is the only way to remove a message from a direct or group
--   message without being its sender. It needs an open report, and it writes the action,
--   the report's history and the audit log together.
-- * posting_restrictions pauses one person's writing everywhere but support.
-- * take_rate_limit() counts in the database, so a limit holds across API instances.

create table public.message_reports (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  channel_id uuid references public.channels(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  reporter_profile_id uuid references public.profiles(id) on delete set null,
  -- Who wrote the message.
  subject_profile_id uuid references public.profiles(id) on delete set null,
  reason text not null check (
    reason in ('child_safety', 'bullying', 'inappropriate', 'privacy', 'spam', 'other')
  ),
  note text check (char_length(note) between 1 and 1000),
  is_confidential boolean not null default false,
  -- The message as it was when reported, and those around it that the reporter could see.
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array'),
  evidence_purged_at timestamptz,
  status text not null default 'open' check (status in ('open', 'closed')),
  outcome text check (outcome in ('dismissed', 'actioned')),
  closed_by_profile_id uuid references public.profiles(id) on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint message_reports_closed_check check (
    (status = 'closed') = (closed_at is not null) and (status = 'closed') = (outcome is not null)
  )
);
create unique index message_reports_one_open_per_reporter_idx
  on public.message_reports (message_id, reporter_profile_id) where status = 'open';
create index message_reports_open_message_idx
  on public.message_reports (message_id) where status = 'open';
create index message_reports_queue_idx
  on public.message_reports (org_id, status, created_at desc);
create index message_reports_subject_idx on public.message_reports (subject_profile_id);
create index message_reports_purge_idx on public.message_reports (closed_at)
  where status = 'closed' and evidence_purged_at is null;

create table public.message_report_events (
  id uuid primary key default public.uuid_generate_v7(),
  report_id uuid not null references public.message_reports(id) on delete cascade,
  actor_profile_id uuid references public.profiles(id) on delete set null,
  kind text not null check (
    kind in ('reported', 'message_removed', 'posting_paused', 'account_suspended', 'closed')
  ),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index message_report_events_report_idx
  on public.message_report_events (report_id, created_at);

create table public.posting_restrictions (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  report_id uuid references public.message_reports(id) on delete set null,
  ends_at timestamptz not null,
  created_by_profile_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  lifted_by_profile_id uuid references public.profiles(id) on delete set null,
  lifted_at timestamptz,
  constraint posting_restrictions_ends_after_start check (ends_at > created_at)
);
create index posting_restrictions_account_idx
  on public.posting_restrictions (org_id, account_id, ends_at) where lifted_at is null;

create table public.rate_limit_windows (
  subject_id uuid not null,
  action text not null,
  window_start timestamptz not null,
  used integer not null default 1,
  primary key (subject_id, action, window_start)
);
create index rate_limit_windows_start_idx on public.rate_limit_windows (window_start);

alter table public.message_reports enable row level security;
alter table public.message_report_events enable row level security;
alter table public.posting_restrictions enable row level security;
alter table public.rate_limit_windows enable row level security;
-- No policies: the API decides who sees a report. The functions below do all the writing.
revoke all on public.message_reports, public.message_report_events,
  public.posting_restrictions, public.rate_limit_windows
  from public, anon, authenticated, service_role;
grant select on public.message_reports, public.message_report_events,
  public.posting_restrictions to service_role;

-- ─── Limits ───

-- Uses one of p_limit in the current window. False when none are left.
create or replace function public.take_rate_limit(
  p_subject_id uuid,
  p_action text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used integer;
begin
  insert into public.rate_limit_windows as w (subject_id, action, window_start)
  values (
    p_subject_id, p_action,
    to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds)
  )
  on conflict (subject_id, action, window_start) do update set used = w.used + 1
  returning used into v_used;
  return v_used <= p_limit;
end;
$$;

-- ─── Paused posting ───

create or replace function public.is_posting_restricted(_org_id uuid, _account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.posting_restrictions
     where org_id = _org_id and account_id = _account_id
       and lifted_at is null and ends_at > now()
  );
$$;

create or replace function public.resolve_conversation_access(
  _org_id uuid,
  _channel_id uuid,
  _auth_user_id uuid,
  _profile_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  ch public.channels%rowtype;
  my_account uuid;
  account_status public.account_status;
  own_profile boolean := false;
  is_member boolean := false;
  member_role text;
  profile_kind public.profile_kind;
  is_dm boolean;
  profile_account uuid;
  is_restricted boolean;
  is_class boolean;
  is_public boolean;
  in_kinds boolean;
  may_announce boolean;
  may_moderate boolean;
  is_manager boolean;
  is_operational boolean := false;
  is_inside boolean;
  in_audience boolean;
  mode text := 'none';
  reason text;
  can_read boolean := false;
  can_post boolean := false;
  can_reply boolean := false;
begin
  select * into ch
    from public.channels c
   where c.id = _channel_id and c.org_id = _org_id and c.deleted_at is null;
  select a.id, a.status into my_account, account_status
    from public.accounts a
   where a.org_id = _org_id and a.auth_user_id = _auth_user_id and a.deleted_at is null;
  select p.kind, p.account_id = my_account, p.account_id
    into profile_kind, own_profile, profile_account
    from public.profiles p
   where p.id = _profile_id and p.org_id = _org_id and p.deleted_at is null
     and (
       p.account_id = my_account
       or exists (
         select 1 from public.family_links fl
          where fl.org_id = _org_id
            and fl.child_account_id = p.account_id
            and fl.guardian_account_id = my_account
            and fl.deleted_at is null
       )
     );

  if ch.id is null or my_account is null or profile_kind is null then
    reason := 'no_access';
  elsif account_status <> 'active' then
    reason := 'inactive_account';
  end if;
  if reason is not null then
    return jsonb_build_object(
      'mode', 'none', 'reason', reason, 'isMember', false,
      'canRead', false, 'canPost', false, 'canReply', false, 'canReact', false,
      'canUpload', false, 'canPin', false, 'canModerate', false,
      'canAddPeople', false, 'canJoin', false, 'canLeave', false
    );
  end if;

  is_dm := ch.kind in ('dm', 'group_dm');
  is_class := ch.purpose = 'learning-space'
    or coalesce(ch.primary_entity_kind = 'learning_space', false);
  -- Open channels are for their audience only; a null audience means everyone.
  in_kinds := ch.audience_kinds is null or profile_kind = any(ch.audience_kinds);
  is_public := ch.join_mode = 'open' and ch.kind = 'channel' and in_kinds;
  select true, cm.role_in_channel into is_member, member_role
    from public.channel_members cm
   where cm.org_id = _org_id and cm.channel_id = _channel_id
     and cm.profile_id = _profile_id and cm.deleted_at is null
   limit 1;
  is_member := coalesce(is_member, false);
  is_manager := is_member and coalesce(member_role = 'manager', false);

  -- Staff permissions belong to the person, not to a child they act for.
  may_announce := own_profile
    and public.has_org_permission_for_user(_org_id, _auth_user_id, 'channels.announce');
  may_moderate := own_profile and not is_dm
    and public.has_org_permission_for_user(_org_id, _auth_user_id, 'messages.moderate');
  if own_profile and is_class and not is_member then
    is_operational := public.has_org_permission_for_user(_org_id, _auth_user_id, 'messages.post');
  end if;

  if is_member then
    mode := 'member';
  elsif ch.purpose = 'support' then
    mode := 'support';
  elsif own_profile and not is_dm
    and public.has_org_permission_for_user(_org_id, _auth_user_id, 'messages.view') then
    mode := 'observer';
  elsif is_dm and own_profile and exists (
    select 1
      from public.channel_members cm
      join public.profiles child on child.id = cm.profile_id and child.deleted_at is null
      join public.family_links fl
        on fl.org_id = _org_id
       and fl.child_account_id = child.account_id
       and fl.guardian_account_id = my_account
       and fl.deleted_at is null
     where cm.channel_id = _channel_id and cm.deleted_at is null
  ) then
    mode := 'supervisor';
  elsif is_public then
    mode := 'visitor';
  end if;
  -- Staff who post announcements or in classes don't have to join first.
  is_inside := is_member or is_operational
    or (ch.purpose = 'announcements' and may_announce);
  can_read := mode in ('member', 'support', 'observer', 'supervisor');
  in_audience := is_inside or is_public;

  if ch.status <> 'active' then
    -- Someone outside isn't told even that much.
    reason := case when mode = 'none' and not is_inside then 'no_access' else 'archived' end;
  elsif ch.purpose = 'support' then
    can_post := true;
    can_reply := true;
  elsif is_dm then
    can_post := is_member;
    can_reply := is_member;
  else
    can_post := case ch.posting_policy_kind
      when 'everyone' then in_audience
      when 'members-only' then is_inside
      when 'staff-only' then in_audience and (may_announce or is_manager or is_operational)
      when 'owners_only' then in_audience and own_profile and exists (
        select 1 from public.user_roles ur
         where ur.org_id = _org_id and ur.account_id = my_account
           and ur.role_key = 'owner' and ur.deleted_at is null
      )
      else false
    end;
    -- Members may answer an announcement when its threads are switched on.
    can_reply := coalesce(ch.allow_threads, true)
      and (can_post or (ch.purpose = 'announcements' and is_member
                        and ch.posting_policy_kind <> 'read-only'));
  end if;

  -- A pause covers the person acting and whoever they act for. Support stays open, so
  -- they can ask about it.
  is_restricted := ch.purpose not in ('support', 'chass-requests') and (
    public.is_posting_restricted(_org_id, my_account)
    or public.is_posting_restricted(_org_id, profile_account)
  );
  if is_restricted then
    if can_post or can_reply then
      reason := coalesce(reason, 'restricted');
    end if;
    can_post := false;
    can_reply := false;
  end if;

  if reason is null and not can_post then
    reason := case
      when mode = 'none' then 'no_access'
      when is_dm or not in_audience then mode
      when ch.posting_policy_kind = 'read-only' then 'system_only'
      when ch.posting_policy_kind = 'owners_only' then 'owners_only'
      when ch.posting_policy_kind = 'staff-only' then 'staff_only'
      else 'join_first'
    end;
  end if;

  return jsonb_build_object(
    'mode', mode,
    'reason', reason,
    'isMember', is_member,
    'canRead', can_read,
    'canPost', can_post,
    'canReply', can_reply,
    'canReact', ch.status = 'active' and not is_restricted
      and (is_member or mode = 'support')
      and (is_dm or ch.purpose = 'support' or coalesce(ch.allow_reactions, true)),
    -- Students attach files only where the organization allows it.
    'canUpload', can_post and (
      profile_kind <> 'child'
      or coalesce((
        select (o.policies #>> '{messaging,studentAttachments}')::boolean
          from public.org_member_policies o where o.org_id = _org_id
      ), true)
    ),
    'canPin', ch.status = 'active' and not is_restricted and (
      (may_moderate and can_read)
      or (is_member and (is_manager or profile_kind = 'educator'))
    ),
    'canModerate', may_moderate and can_read,
    'canAddPeople', is_dm and is_member and ch.status = 'active' and not is_restricted,
    'canJoin', ch.status = 'active' and is_public and not is_member and not is_class
      and ch.purpose not in ('support', 'chass-requests'),
    -- Members of an automatic channel are its audience, so only open channels can be left.
    'canLeave', is_member and own_profile and (
      ch.kind = 'group_dm'
      or (ch.kind = 'channel' and ch.join_mode = 'open')
    )
  );
end;
$$;

-- ─── Reports ───

-- Files a report; reporting the same message again while it is open returns the first one.
create or replace function public.report_message(
  p_org_id uuid,
  p_message_id uuid,
  p_reporter_profile_id uuid,
  p_reason text,
  p_note text,
  p_is_confidential boolean,
  p_evidence jsonb
)
returns table (report_id uuid, is_new boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
  v_id uuid;
begin
  -- Locked, so the nightly purge can't erase it while it is being reported.
  select id, channel_id, sender_profile_id into m
    from public.messages
   where id = p_message_id and org_id = p_org_id and content_purged_at is null
     for update;
  if m.id is null then
    raise exception 'Message not found' using errcode = 'P0002';
  end if;

  insert into public.message_reports (
    org_id, channel_id, message_id, reporter_profile_id, subject_profile_id,
    reason, note, is_confidential, evidence
  ) values (
    p_org_id, m.channel_id, m.id, p_reporter_profile_id, m.sender_profile_id,
    p_reason, nullif(btrim(p_note), ''), p_is_confidential, p_evidence
  )
  on conflict (message_id, reporter_profile_id) where status = 'open' do nothing
  returning id into v_id;

  if v_id is null then
    return query
      select r.id, false from public.message_reports r
       where r.message_id = m.id and r.reporter_profile_id = p_reporter_profile_id
         and r.status = 'open';
    return;
  end if;
  insert into public.message_report_events (report_id, actor_profile_id, kind)
  values (v_id, p_reporter_profile_id, 'reported');
  return query select v_id, true;
end;
$$;

/*
 * One action on an open report, with its history and audit entry in the same transaction.
 *
 * remove   deletes the message, in any kind of conversation
 * pause    stops the person posting for p_hours, replacing an earlier pause
 * suspend  suspends their account
 * close    closes it, and other open reports of the same message that the same people
 *          handle; 'actioned' when anything was done, otherwise 'dismissed'
 *
 * The API checks who may act, and on whom.
 */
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
    insert into public.org_audit_events (org_id, actor_account_id, action, target_type, target_id, details)
    values (rep.org_id, v_actor_account, 'message.moderated', 'message', rep.message_id::text,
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
    insert into public.org_audit_events (org_id, actor_account_id, action, target_type, target_id, details)
    values (rep.org_id, v_actor_account, v_audit, 'account', v_subject_account::text, v_details);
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
    insert into public.org_audit_events (org_id, actor_account_id, action, target_type, target_id, details)
    values (rep.org_id, v_actor_account, 'message_report.closed', 'message_report', rep.id::text,
            v_details || jsonb_build_object('outcome', v_outcome, 'reports', cardinality(v_ids)));
    return;
  end if;

  raise exception 'Unknown action' using errcode = '22023';
end;
$$;

-- Ends a pause early, or gives a suspended account back.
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
  insert into public.org_audit_events (org_id, actor_account_id, action, target_type, target_id)
  values (p_org_id, (select account_id from public.profiles where id = p_actor_profile_id),
          v_audit, 'account', p_account_id::text);
  return true;
end;
$$;

-- Retention holds a reported message until its reports close, then erases the copies too.
create or replace function public.purge_deleted_message_content(
  p_batch_size integer default 500,
  p_max_batches integer default 40
)
returns jsonb
language plpgsql
security definer
set search_path = public
set lock_timeout = '5s'
as $$
declare
  v_batch integer := least(greatest(coalesce(p_batch_size, 500), 1), 5000);
  v_max integer := least(greatest(coalesce(p_max_batches, 40), 1), 200);
  v_ids uuid[];
  v_table text;
  v_messages bigint := 0;
  v_revisions bigint := 0;
  v_reports bigint := 0;
begin
  for i in 1..v_max loop
    select array_agg(due.id) into v_ids
      from (
        select m.id
          from public.orgs o
          cross join lateral (
            select id from public.messages
             where org_id = o.id
               and deleted_at < now()
                 - make_interval(days => public.deleted_message_retention_days(o.id))
               and content_purged_at is null
               -- Held while someone is looking into it.
               and not exists (
                 select 1 from public.message_reports r
                  where r.message_id = messages.id and r.status = 'open')
             limit v_batch
               for update skip locked
          ) m
         limit v_batch
      ) due;
    exit when v_ids is null;

    -- A file is only erased when no other message still uses it.
    insert into public.storage_purge_queue (bucket_id, path)
    select 'channel-files', f.path
      from (
        select url as path from public.channel_files where message_id = any(v_ids)
        union
        select url from public.channel_media where message_id = any(v_ids)
        union
        select coalesce(payload ->> 'storagePath', payload ->> 'url')
          from public.message_audio_recording where message_id = any(v_ids)
      ) f
     where f.path is not null
       and f.path !~* '^https?://'
       and not exists (
         select 1 from public.channel_files x
          where x.url = f.path and x.message_id <> all(v_ids))
       and not exists (
         select 1 from public.channel_media x
          where x.url = f.path and x.message_id <> all(v_ids))
    on conflict do nothing;

    foreach v_table in array array[
      'channel_files', 'channel_media',
      'message_text', 'message_image', 'message_file', 'message_audio_recording',
      'message_link_preview', 'message_design_file_update', 'message_payment_reminder',
      'message_event_reminder', 'message_feedback_request', 'message_lesson_assignment',
      'message_progress_update', 'message_session_booking', 'message_session_complete',
      'message_session_summary', 'message_homework_submission',
      'message_live_session_started', 'message_reactions', 'message_reaction_counts',
      'message_revisions'
    ] loop
      execute format('delete from public.%I where message_id = any($1)', v_table) using v_ids;
    end loop;
    -- A thread keeps a copy of the start of its first message.
    update public.threads set snippet = null
     where parent_message_id = any(v_ids) and snippet is not null;
    update public.messages set content_purged_at = now() where id = any(v_ids);
    v_messages := v_messages + cardinality(v_ids);
  end loop;

  -- Earlier versions of messages that are still there.
  delete from public.message_revisions r
   where r.created_at < now() - interval '1 day'
     and r.created_at < now()
       - make_interval(days => public.deleted_message_retention_days(r.org_id))
     and not exists (
       select 1 from public.message_reports rep
        where rep.message_id = r.message_id and rep.status = 'open');
  get diagnostics v_revisions = row_count;

  -- The copy a report kept, once the report has been closed for as long.
  update public.message_reports r
     set evidence = '[]'::jsonb, note = null, evidence_purged_at = now()
   where r.status = 'closed'
     and r.evidence_purged_at is null
     and r.closed_at < now()
       - make_interval(days => public.deleted_message_retention_days(r.org_id));
  get diagnostics v_reports = row_count;

  delete from public.rate_limit_windows where window_start < now() - interval '2 days';

  return jsonb_build_object(
    'messages', v_messages, 'revisions', v_revisions, 'reports', v_reports);
end;
$$;

do $do$
declare
  fn text;
begin
  foreach fn in array array[
    'take_rate_limit(uuid, text, integer, integer)',
    'is_posting_restricted(uuid, uuid)',
    'report_message(uuid, uuid, uuid, text, text, boolean, jsonb)',
    'act_on_message_report(uuid, uuid, text, integer)',
    'lift_member_restriction(uuid, uuid, uuid, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end
$do$;
