-- Community channels (ADR-028 §10): adults of one organization, who agreed to its rules.
--
-- * community.moderate is the permission to run them. Any role can hold it; Owner and
--   Admin do by default.
-- * Posts that need a look first wait in held_posts. They become messages only when
--   approve_held_post() posts them, so nothing unapproved reaches a feed, a
--   notification or a live update.
-- * member_blocks hides someone's community posts from the person who blocked them, and
--   closes direct messages between the two.
-- * community_publications are reviewed copies of a question and its answers, shown to
--   signed-out visitors while each author agrees. Nothing here is open to `anon`: the
--   API reads community_page().

-- builtin-role-defaults:begin
alter table public.builtin_role_default_permissions
  drop constraint builtin_role_default_permissions_permission_check;
alter table public.builtin_role_default_permissions
  add constraint builtin_role_default_permissions_permission_check
  check (
    permission in (
      'channels.announce',
      'messages.view',
      'messages.audit',
      'messages.post',
      'messages.moderate',
      'messages.review',
      'community.moderate',
      'support.answer',
      'support.confidential',
      'sessions.host'
    )
  );

delete from public.builtin_role_default_permissions;
insert into public.builtin_role_default_permissions (role_key, permission) values
  ('owner', 'channels.announce'),
  ('owner', 'messages.view'),
  ('owner', 'messages.audit'),
  ('owner', 'messages.post'),
  ('owner', 'messages.moderate'),
  ('owner', 'messages.review'),
  ('owner', 'community.moderate'),
  ('owner', 'support.answer'),
  ('owner', 'support.confidential'),
  ('owner', 'sessions.host'),
  ('admin', 'channels.announce'),
  ('admin', 'messages.post'),
  ('admin', 'messages.moderate'),
  ('admin', 'messages.review'),
  ('admin', 'community.moderate'),
  ('admin', 'sessions.host'),
  ('staff', 'channels.announce'),
  ('staff', 'messages.view'),
  ('staff', 'messages.audit'),
  ('staff', 'messages.post'),
  ('staff', 'messages.moderate'),
  ('staff', 'messages.review'),
  ('staff', 'support.answer'),
  ('staff', 'sessions.host');
-- builtin-role-defaults:end

-- An organization that chose its own Admin set keeps the default's meaning.
update public.org_builtin_role_permissions
   set permissions = permissions || '["community.moderate"]'::jsonb, updated_at = now()
 where role_key = 'admin' and permissions ? 'messages.moderate'
   and not permissions ? 'community.moderate';

-- ─── Channel settings ───

alter table public.channels
  -- Seconds one person waits between posts; 0 is off. How many of someone's first
  -- posts a moderator approves. Both are read only for community channels.
  add column slow_mode_seconds integer not null default 0
    constraint channels_slow_mode_range check (slow_mode_seconds between 0 and 86400),
  add column approval_posts smallint not null default 3
    constraint channels_approval_posts_range check (approval_posts between 0 and 50),
  -- Adults only, and only by joining: nobody is put into a community.
  add constraint channels_community_shape check (
    purpose <> 'community'
    or (
      kind = 'channel' and join_mode = 'open'
      and audience_kinds is not null
      and audience_kinds <@ array['guardian', 'educator', 'staff']::public.profile_kind[]
    )
  );

-- ─── Tables ───

create table public.community_agreements (
  org_id uuid not null references public.orgs(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  rules_version integer not null check (rules_version > 0),
  agreed_at timestamptz not null default now(),
  primary key (org_id, account_id, rules_version)
);

create table public.member_blocks (
  org_id uuid not null references public.orgs(id) on delete cascade,
  blocker_account_id uuid not null references public.accounts(id) on delete cascade,
  blocked_account_id uuid not null references public.accounts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (org_id, blocker_account_id, blocked_account_id),
  constraint member_blocks_not_self check (blocker_account_id <> blocked_account_id)
);
create index member_blocks_blocked_idx on public.member_blocks (blocked_account_id);

create table public.held_posts (
  -- Also the id of the message it becomes, so sending it twice holds it once.
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  channel_id uuid not null references public.channels(id) on delete cascade,
  author_profile_id uuid not null references public.profiles(id) on delete cascade,
  thread_parent_id uuid references public.messages(id) on delete cascade,
  -- Cleared once it is posted, and after the retention period when it isn't.
  content text check (char_length(content) between 1 and 20000),
  mentions jsonb not null default '[]'::jsonb check (jsonb_typeof(mentions) = 'array'),
  reasons text[] not null check (
    cardinality(reasons) > 0 and reasons <@ array['new_member', 'contact_details', 'link']
  ),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'returned', 'withdrawn')),
  -- What the moderator told the author.
  response text check (char_length(response) between 1 and 500),
  decided_by_profile_id uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint held_posts_decided_check check ((status = 'pending') = (decided_at is null)),
  constraint held_posts_pending_has_content check (status <> 'pending' or content is not null)
);
create index held_posts_queue_idx on public.held_posts (org_id, created_at) where status = 'pending';
create index held_posts_author_idx on public.held_posts (author_profile_id, created_at desc);
create index held_posts_channel_idx on public.held_posts (channel_id);

create table public.community_publications (
  id uuid primary key default public.uuid_generate_v7(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  channel_id uuid not null references public.channels(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 120),
  title text not null check (char_length(btrim(title)) between 5 and 150),
  status text not null default 'published' check (status in ('published', 'withdrawn')),
  created_by_profile_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  constraint community_publications_withdrawn_check
    check ((status = 'withdrawn') = (withdrawn_at is not null))
);
create index community_publications_org_idx on public.community_publications (org_id, created_at desc);
create index community_publications_channel_idx on public.community_publications (channel_id);

create table public.community_publication_items (
  id uuid primary key default public.uuid_generate_v7(),
  publication_id uuid not null references public.community_publications(id) on delete cascade,
  -- 0 is the question.
  position smallint not null check (position between 0 and 20),
  message_id uuid references public.messages(id) on delete set null,
  author_profile_id uuid references public.profiles(id) on delete set null,
  author_name text not null check (char_length(author_name) between 1 and 60),
  author_kind public.profile_kind not null,
  -- The reviewed words; erased as soon as the author says no.
  body text check (char_length(body) between 1 and 5000),
  consent text not null default 'pending'
    check (consent in ('pending', 'agreed', 'declined', 'withdrawn')),
  decided_at timestamptz,
  unique (publication_id, position),
  constraint community_publication_items_body_follows_consent
    check ((consent in ('pending', 'agreed')) = (body is not null))
);
create index community_publication_items_message_idx on public.community_publication_items (message_id);
create index community_publication_items_author_idx
  on public.community_publication_items (author_profile_id, consent);

alter table public.community_agreements enable row level security;
alter table public.member_blocks enable row level security;
alter table public.held_posts enable row level security;
alter table public.community_publications enable row level security;
alter table public.community_publication_items enable row level security;
-- No policies: only the API reads and writes these.
revoke all on public.community_agreements, public.member_blocks, public.held_posts,
  public.community_publications, public.community_publication_items
  from public, anon, authenticated, service_role;
grant select, insert, delete on public.member_blocks to service_role;
grant select, insert on public.community_agreements to service_role;
grant select, insert, update on public.held_posts to service_role;
grant select on public.community_publications, public.community_publication_items to service_role;

-- ─── Who may take part ───

-- The rules people agree to; COMMUNITY_RULES_VERSION in shared-types is the same number.
create or replace function public.community_rules_version()
returns integer language sql immutable
set search_path = public
as $$ select 1 $$;

create or replace function public.has_agreed_to_community_rules(_org_id uuid, _account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.community_agreements
     where org_id = _org_id and account_id = _account_id
       and rules_version = public.community_rules_version()
  );
$$;

-- An adult who finished signing up, with an active account and a confirmed email.
create or replace function public.is_verified_adult(
  _account_id uuid,
  _kind public.profile_kind
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _kind in ('guardian', 'educator', 'staff') and exists (
    select 1
      from public.accounts a
      join auth.users u on u.id = a.auth_user_id
     where a.id = _account_id and a.status = 'active' and a.deleted_at is null
       and a.onboarding_completed_at is not null
       and u.email_confirmed_at is not null
  );
$$;

-- Whatever adds someone, a community has only verified adults who agreed to its rules.
create or replace function public.guard_community_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind public.profile_kind;
  v_account uuid;
begin
  if new.deleted_at is not null or not exists (
    select 1 from public.channels where id = new.channel_id and purpose = 'community'
  ) then
    return new;
  end if;
  -- Marking a member as manager is not joining.
  if tg_op = 'UPDATE' and old.deleted_at is null
     and old.profile_id = new.profile_id and old.channel_id = new.channel_id then
    return new;
  end if;
  select kind, account_id into v_kind, v_account from public.profiles where id = new.profile_id;
  if not public.is_verified_adult(v_account, v_kind) then
    raise exception 'Only adults with a confirmed email can join a community channel'
      using errcode = 'P0001';
  end if;
  if v_kind <> 'staff' and not public.has_agreed_to_community_rules(new.org_id, v_account) then
    raise exception 'Agree to the community rules first' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger channel_members_guard_community
  before insert or update on public.channel_members
  for each row execute function public.guard_community_member();

-- ─── Blocking ───

-- Whether the caller blocked this sender. Someone who moderates still sees everything.
create or replace function public.is_hidden_by_block(_org_id uuid, _sender_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.member_blocks b
      join public.profiles sender on sender.account_id = b.blocked_account_id
     where b.org_id = _org_id
       and sender.id = _sender_profile_id
       and b.blocker_account_id = any(public.current_account_ids())
  ) and not public.has_org_permission(_org_id, 'community.moderate');
$$;

create or replace function public.can_access_message(_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.messages m
    join public.channels c on c.id = m.channel_id
    where m.id = _message_id
      and m.deleted_at is null
      and c.deleted_at is null
      and (
        (
          c.purpose = 'support'
          and public.is_active_org_member(m.org_id)
          and public.can_access_support_message(m.id)
        )
        or (
          c.purpose is distinct from 'support'
          and public.is_channel_member(m.channel_id)
          and (
            c.purpose is distinct from 'community'
            or not public.is_hidden_by_block(m.org_id, m.sender_profile_id)
          )
          and (
            m.visibility_type = 'all'
            or (
              m.visibility_type = 'sender-only'
              and public.is_profile_owner(m.sender_profile_id)
            )
            or (
              m.visibility_type = 'recipient-only'
              and m.visibility_user_id is not null
              and exists (
                select 1
                from public.profiles vp
                where vp.id = m.visibility_user_id
                  and vp.account_id = any(public.current_account_ids())
                  and vp.deleted_at is null
              )
            )
            or (
              m.visibility_type = 'specific-users'
              and exists (
                select 1
                from public.profiles vp
                where vp.id = any(coalesce(m.visibility_user_ids, '{}'::uuid[]))
                  and vp.account_id = any(public.current_account_ids())
                  and vp.deleted_at is null
              )
            )
          )
        )
      )
  );
$$;

-- Reading a channel without being in it: messages.view, or community.moderate for the
-- communities it runs.
create or replace function public.can_staff_observe_channel(_channel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.channels c
    where c.id = _channel_id
      and c.deleted_at is null
      and c.kind not in ('dm', 'group_dm')
      and (
        public.has_org_permission(c.org_id, 'messages.view')
        or (c.purpose = 'community'
            and public.has_org_permission(c.org_id, 'community.moderate'))
      )
      and not public.is_channel_member(c.id)
  );
$$;

-- ─── The access rule ───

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
  is_community boolean;
  runs_community boolean := false;
  is_verified boolean := true;
  has_agreed boolean := true;
  is_blocked boolean := false;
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
  is_community := ch.purpose = 'community';
  -- A community is joined by adults for themselves, never on a child's behalf.
  is_public := ch.join_mode = 'open' and ch.kind = 'channel' and in_kinds
    and (not is_community or own_profile);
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
  if is_community then
    -- Whoever moderates the community reads and posts in it without joining.
    runs_community := own_profile
      and public.has_org_permission_for_user(_org_id, _auth_user_id, 'community.moderate');
    may_moderate := may_moderate or runs_community;
    is_verified := public.is_verified_adult(my_account, profile_kind);
    has_agreed := profile_kind = 'staff'
      or public.has_agreed_to_community_rules(_org_id, my_account);
  end if;
  if ch.kind = 'dm' then
    is_blocked := exists (
      select 1
        from public.channel_members cm
        join public.profiles other on other.id = cm.profile_id
        join public.member_blocks b
          on b.org_id = _org_id
         and ((b.blocker_account_id = profile_account and b.blocked_account_id = other.account_id)
           or (b.blocked_account_id = profile_account and b.blocker_account_id = other.account_id))
       where cm.channel_id = _channel_id and cm.deleted_at is null
    );
  end if;
  if own_profile and is_class and not is_member then
    is_operational := public.has_org_permission_for_user(_org_id, _auth_user_id, 'messages.post');
  end if;

  if is_member then
    mode := 'member';
  elsif ch.purpose = 'support' then
    mode := 'support';
  elsif runs_community or (own_profile and not is_dm
    and public.has_org_permission_for_user(_org_id, _auth_user_id, 'messages.view')) then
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
  is_inside := is_member or is_operational or runs_community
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

  -- Neither is told who blocked whom.
  if is_blocked and can_post then
    reason := coalesce(reason, 'blocked');
    can_post := false;
    can_reply := false;
  end if;
  if is_community and not runs_community and (can_post or can_reply) then
    if not is_verified then
      reason := coalesce(reason, 'verify_first');
    elsif not has_agreed then
      reason := coalesce(reason, 'agree_first');
    end if;
    if reason is not null then
      can_post := false;
      can_reply := false;
    end if;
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
      when is_community and not is_verified then 'verify_first'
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
    'canReact', ch.status = 'active' and not is_restricted and not is_blocked
      and (not is_community or runs_community or (is_verified and has_agreed))
      and (is_member or mode = 'support')
      and (is_dm or ch.purpose = 'support' or coalesce(ch.allow_reactions, true)),
    -- Students attach files only where the organization allows it.
    -- Nobody shares files in a community, where strangers would open them.
    'canUpload', can_post and not is_community and (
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
      and ch.purpose not in ('support', 'chass-requests')
      and is_verified and not is_restricted,
    'needsAgreement', is_community and not has_agreed,
    -- Members of an automatic channel are its audience, so only open channels can be left.
    'canLeave', is_member and own_profile and (
      ch.kind = 'group_dm'
      or (ch.kind = 'channel' and ch.join_mode = 'open')
    )
  );
end;
$$;

-- ─── Held posts ───

-- How many posts someone has in the organization's communities. Removed ones don't count.
create or replace function public.community_post_count(_org_id uuid, _account_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select count(*)
    from public.messages m
    join public.channels c on c.id = m.channel_id and c.purpose = 'community'
    join public.profiles p on p.id = m.sender_profile_id
   where m.org_id = _org_id and p.account_id = _account_id and m.deleted_at is null;
$$;

-- When someone last posted in a channel, counting posts that are waiting.
create or replace function public.last_community_post_at(_channel_id uuid, _account_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select greatest(
    (select max(m.created_at) from public.messages m
       join public.profiles p on p.id = m.sender_profile_id
      where m.channel_id = _channel_id and p.account_id = _account_id),
    (select max(h.created_at) from public.held_posts h
       join public.profiles p on p.id = h.author_profile_id
      where h.channel_id = _channel_id and p.account_id = _account_id)
  );
$$;

-- Posts a held post as its author, in one step: the message, its thread and the record.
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
  insert into public.org_audit_events (org_id, actor_account_id, action, target_type, target_id, details)
  values (p_org_id, v_actor_account, 'community.post_approved', 'message', post.id::text,
          jsonb_build_object('channelId', post.channel_id,
                             'authorProfileId', post.author_profile_id));
end;
$$;

-- ─── Published answers ───

-- Saves a reviewed copy and starts asking for consent. The publisher's own words need no
-- separate yes. Each message must be an ordinary post of one thread in a community.
create or replace function public.create_community_publication(
  p_org_id uuid,
  p_actor_profile_id uuid,
  p_root_message_id uuid,
  p_slug text,
  p_title text,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel uuid;
  v_id uuid;
  v_count integer;
begin
  select m.channel_id into v_channel
    from public.messages m
    join public.channels c on c.id = m.channel_id
   where m.id = p_root_message_id and m.org_id = p_org_id and m.deleted_at is null
     and m.thread_parent_id is null and c.purpose = 'community' and c.deleted_at is null;
  if v_channel is null then
    raise exception 'Choose a question from a community channel' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.community_publication_items i
      join public.community_publications p on p.id = i.publication_id
     where i.message_id = p_root_message_id and i.position = 0 and p.status = 'published'
  ) then
    raise exception 'This question already has a page. Take that one down first.'
      using errcode = 'P0001';
  end if;
  insert into public.community_publications (org_id, channel_id, slug, title, created_by_profile_id)
  values (p_org_id, v_channel, p_slug, btrim(p_title), p_actor_profile_id)
  returning id into v_id;

  insert into public.community_publication_items
    (publication_id, position, message_id, author_profile_id, author_name, author_kind, body,
     consent, decided_at)
  select v_id, item.ordinality - 1, m.id, p.id,
         left(coalesce(nullif(btrim(p.first_name), ''),
                       nullif(split_part(btrim(p.display_name), ' ', 1), ''), 'Member'), 60),
         p.kind, item.value ->> 'body',
         case when p.id = p_actor_profile_id then 'agreed' else 'pending' end,
         case when p.id = p_actor_profile_id then now() end
    from jsonb_array_elements(p_items) with ordinality item
    join public.messages m on m.id = (item.value ->> 'messageId')::uuid
    join public.profiles p on p.id = m.sender_profile_id
   where m.org_id = p_org_id and m.channel_id = v_channel and m.deleted_at is null
     and (m.id = p_root_message_id) = (item.ordinality = 1)
     and (m.id = p_root_message_id or m.thread_parent_id = p_root_message_id);
  get diagnostics v_count = row_count;
  if v_count <> jsonb_array_length(p_items) or v_count < 2 then
    raise exception 'Choose the question and at least one of its replies' using errcode = 'P0001';
  end if;
  return v_id;
end;
$$;

-- An author's yes, no or change of mind, for everything of theirs on one page.
create or replace function public.answer_community_publication(
  p_org_id uuid,
  p_publication_id uuid,
  p_profile_id uuid,
  p_agree boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.community_publication_items i
     set consent = case when p_agree then 'agreed'
                        when i.consent = 'agreed' then 'withdrawn' else 'declined' end,
         -- A no erases the copy, so there is nothing left to publish by mistake.
         body = case when p_agree then i.body end,
         decided_at = now()
    from public.community_publications p
   where p.id = i.publication_id and p.id = p_publication_id and p.org_id = p_org_id
     and i.author_profile_id = p_profile_id
     and i.consent = any(case when p_agree then array['pending'] else array['pending', 'agreed'] end);
  return found;
end;
$$;

create or replace function public.withdraw_community_publication(
  p_org_id uuid,
  p_publication_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.community_publications
     set status = 'withdrawn', withdrawn_at = now()
   where id = p_publication_id and org_id = p_org_id and status = 'published';
  if not found then
    return false;
  end if;
  update public.community_publication_items
     set body = null, consent = case consent when 'agreed' then 'withdrawn' else 'declined' end,
         decided_at = now()
   where publication_id = p_publication_id and body is not null;
  return true;
end;
$$;

-- Deleting a message, by its author or a moderator, takes it off any page too.
create or replace function public.unpublish_deleted_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.community_publication_items
     set body = null, consent = 'withdrawn', decided_at = now()
   where message_id = new.id and body is not null;
  return new;
end;
$$;
create trigger messages_unpublish_deleted
  after update of deleted_at on public.messages
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function public.unpublish_deleted_message();

-- The items a page shows now: agreed to, by people who are still here.
create or replace function public.community_page_items(_publication_id uuid)
returns table (item_position smallint, author_name text, author_kind public.profile_kind, body text)
language sql
stable
security definer
set search_path = public
as $$
  select i.position, i.author_name, i.author_kind, i.body
    from public.community_publication_items i
    join public.messages m on m.id = i.message_id and m.deleted_at is null
    join public.profiles p on p.id = i.author_profile_id and p.deleted_at is null
    join public.accounts a on a.id = p.account_id and a.status = 'active' and a.deleted_at is null
   where i.publication_id = _publication_id and i.consent = 'agreed'
   order by i.position;
$$;

-- Public pages, for the API to serve: one by slug, or all of them for the sitemap. A page
-- needs its question and at least one answer.
create or replace function public.community_pages(_slug text default null)
returns table (
  slug text, title text, org_name text, org_slug text, org_id uuid,
  published_at timestamptz, items jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  select p.slug, p.title, o.name, o.slug, o.id, p.created_at, shown.items
    from public.community_publications p
    join public.orgs o on o.id = p.org_id and o.deleted_at is null
    join public.channels c
      on c.id = p.channel_id and c.status = 'active' and c.deleted_at is null
    cross join lateral (
      select jsonb_agg(jsonb_build_object('authorName', author_name, 'authorKind', author_kind,
                                          'body', body) order by item_position) as items,
             bool_or(item_position = 0) as has_question, count(*) as total
        from public.community_page_items(p.id)
    ) shown
   where p.status = 'published' and (_slug is null or p.slug = _slug)
     and shown.has_question and shown.total > 1
   order by p.created_at desc
   limit 1000;
$$;

-- ─── How the pilot is going ───

-- "Answered" is a reply by someone else within a day, among questions at least a day old.
create or replace function public.community_measures(_org_id uuid, _since timestamptz)
returns table (
  channel_id uuid, topic text, members bigint, questions bigint, due_questions bigint,
  answered_in_a_day bigint, held bigint, waiting bigint, median_minutes_to_decide numeric,
  reports bigint, child_safety_reports bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.topic,
         (select count(*) from public.channel_members cm
           where cm.channel_id = c.id and cm.deleted_at is null),
         q.questions, q.due, q.answered, h.held, h.waiting, h.median_minutes,
         r.reports, r.child_safety
    from public.channels c
    cross join lateral (
      select count(*) as questions,
             count(*) filter (where m.created_at < now() - interval '1 day') as due,
             count(*) filter (where m.created_at < now() - interval '1 day' and exists (
               select 1 from public.messages reply
                where reply.thread_parent_id = m.id and reply.deleted_at is null
                  and reply.sender_profile_id <> m.sender_profile_id
                  and reply.created_at <= m.created_at + interval '1 day')) as answered
        from public.messages m
        join public.profiles p on p.id = m.sender_profile_id
       where m.channel_id = c.id and m.thread_parent_id is null and m.deleted_at is null
         and m.created_at >= _since and p.kind <> 'staff'
    ) q
    cross join lateral (
      select count(*) as held, count(*) filter (where status = 'pending') as waiting,
             round((percentile_cont(0.5) within group (
               order by extract(epoch from decided_at - created_at) / 60)
               filter (where status in ('approved', 'returned')))::numeric) as median_minutes
        from public.held_posts where channel_id = c.id and created_at >= _since
    ) h
    cross join lateral (
      select count(*) filter (where reason <> 'child_safety' and not is_confidential) as reports,
             count(*) filter (where reason = 'child_safety' or is_confidential) as child_safety
        from public.message_reports where channel_id = c.id and created_at >= _since
    ) r
   where c.org_id = _org_id and c.purpose = 'community' and c.deleted_at is null
   order by lower(c.topic), c.id;
$$;

-- ─── Retention ───

-- Posts that were never published are kept as long as deleted messages are.
create or replace function public.purge_held_posts()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count bigint;
begin
  update public.held_posts h
     set content = null, mentions = '[]'::jsonb, response = null
   where h.status in ('returned', 'withdrawn') and h.content is not null
     and h.decided_at < now()
       - make_interval(days => public.deleted_message_retention_days(h.org_id));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

do $do$
begin
  if exists (select 1 from cron.job where jobname = 'held-post-retention') then
    perform cron.unschedule('held-post-retention');
  end if;
  perform cron.schedule('held-post-retention', '3 4 * * *', 'select public.purge_held_posts();');
end
$do$;

do $do$
declare
  fn text;
begin
  foreach fn in array array[
    'community_rules_version()',
    'has_agreed_to_community_rules(uuid, uuid)',
    'is_verified_adult(uuid, public.profile_kind)',
    'guard_community_member()',
    'unpublish_deleted_message()',
    'community_post_count(uuid, uuid)',
    'last_community_post_at(uuid, uuid)',
    'approve_held_post(uuid, uuid, uuid)',
    'create_community_publication(uuid, uuid, uuid, text, text, jsonb)',
    'answer_community_publication(uuid, uuid, uuid, boolean)',
    'withdraw_community_publication(uuid, uuid)',
    'community_page_items(uuid)',
    'community_pages(text)',
    'community_measures(uuid, timestamptz)',
    'purge_held_posts()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end
$do$;
-- Row-level security calls this one as the reader.
revoke all on function public.is_hidden_by_block(uuid, uuid) from public, anon;
grant execute on function public.is_hidden_by_block(uuid, uuid) to authenticated, service_role;
