-- Reviewing private messages and hosting live sessions follow the roles matrix
-- (ADR-016), as reading, posting and moderating already do (ADR-015).
--
--   messages.review  read messages sent to only some people in channels the caller
--                    can see; was Owner, Admin, Staff or a staff profile
--   sessions.host    host a Zoom live session; was Owner, Admin, Staff or a staff
--                    profile (tutors in the channel, and whoever started it, still host)
--
-- The defaults keep what each role could do. Organizations' own Admin and Staff sets,
-- and custom roles (which replace the Staff set), get the new permissions their role
-- already had, along with support.answer, which apps/api and the web check: only the
-- Staff role answered support questions.

-- builtin-role-defaults:begin
alter table public.builtin_role_default_permissions
  drop constraint builtin_role_default_permissions_permission_check;
alter table public.builtin_role_default_permissions
  add constraint builtin_role_default_permissions_permission_check
  check (
    permission in (
      'messages.view',
      'messages.post',
      'messages.moderate',
      'messages.review',
      'sessions.host'
    )
  );

delete from public.builtin_role_default_permissions;
insert into public.builtin_role_default_permissions (role_key, permission) values
  ('owner', 'messages.view'),
  ('owner', 'messages.post'),
  ('owner', 'messages.moderate'),
  ('owner', 'messages.review'),
  ('owner', 'sessions.host'),
  ('admin', 'messages.post'),
  ('admin', 'messages.moderate'),
  ('admin', 'messages.review'),
  ('admin', 'sessions.host'),
  ('staff', 'messages.view'),
  ('staff', 'messages.post'),
  ('staff', 'messages.moderate'),
  ('staff', 'messages.review'),
  ('staff', 'sessions.host');
-- builtin-role-defaults:end

update public.org_builtin_role_permissions r
set permissions = (
  select jsonb_agg(distinct key order by key)
  from (
    select jsonb_array_elements_text(r.permissions) as key
    union
    select unnest(
      case r.role_key
        when 'admin' then array['messages.review', 'sessions.host']
        else array['messages.review', 'sessions.host', 'support.answer']
      end
    )
  ) keys
),
updated_at = now()
where r.role_key in ('admin', 'staff');

update public.org_custom_roles r
set permissions = (
  select jsonb_agg(distinct key order by key)
  from (
    select jsonb_array_elements_text(r.permissions) as key
    union
    select unnest(array['messages.review', 'sessions.host', 'support.answer'])
  ) keys
),
updated_at = now();

-- The resolver, for any user. live_session_can_host is asked about a user other than
-- the signed-in one (apps/api passes the meeting link's user), so it can't use
-- auth.uid(). Only the service role may ask about someone else.
create or replace function public.has_org_permission_for_user(
  _org_id uuid,
  _auth_user_id uuid,
  _permission text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select a.id
    from public.accounts a
    where a.org_id = _org_id
      and a.auth_user_id = _auth_user_id
      and a.deleted_at is null
  ),
  my_roles as (
    select distinct ur.role_key::text as role_key
    from public.user_roles ur
    join me on me.id = ur.account_id
    where ur.org_id = _org_id
      and ur.deleted_at is null
      and ur.role_key::text in ('owner', 'admin', 'staff')
  ),
  my_custom_role as (
    select cr.permissions
    from public.org_member_custom_roles mcr
    join me on me.id = mcr.account_id
    join public.org_custom_roles cr
      on cr.org_id = mcr.org_id
     and cr.id = mcr.custom_role_id
    where mcr.org_id = _org_id
  )
  select _auth_user_id is not null and exists (
    select 1
    from my_roles r
    where case
      -- A custom role replaces the Staff set.
      when r.role_key = 'staff' and exists (select 1 from my_custom_role) then
        exists (select 1 from my_custom_role c where c.permissions ? _permission)
      -- The organization changed its Admin or Staff set.
      when r.role_key in ('admin', 'staff') and exists (
        select 1
        from public.org_builtin_role_permissions o
        where o.org_id = _org_id
          and o.role_key = r.role_key
      ) then
        exists (
          select 1
          from public.org_builtin_role_permissions o
          where o.org_id = _org_id
            and o.role_key = r.role_key
            and o.permissions ? _permission
        )
      else
        exists (
          select 1
          from public.builtin_role_default_permissions d
          where d.role_key = r.role_key
            and d.permission = _permission
        )
    end
  );
$$;

revoke all on function public.has_org_permission_for_user(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.has_org_permission_for_user(uuid, uuid, text)
  to service_role;

-- Whether the signed-in user holds a permission: unchanged, now through the resolver.
create or replace function public.has_org_permission(_org_id uuid, _permission text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_org_permission_for_user(_org_id, auth.uid(), _permission);
$$;

-- Reviewing private messages: was is_current_account_org_staff (Owner, Admin, Staff,
-- a staff profile or such a primary role); now `messages.review`.
create or replace function public.can_staff_review_message(_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.messages m
    join public.channels c
      on c.id = m.channel_id
     and c.deleted_at is null
    where m.id = _message_id
      and m.deleted_at is null
      and m.visibility_type <> 'all'
      and c.purpose is distinct from 'support'
      and public.has_org_permission(m.org_id, 'messages.review')
      and (
        public.is_channel_member(m.channel_id)
        or public.can_staff_observe_channel(m.channel_id)
      )
  );
$$;

-- Hosting a Zoom live session: whoever started it and tutors in the channel, as
-- before; Owner, Admin, Staff and staff profiles are replaced by `sessions.host`.
create or replace function public.live_session_can_host(p_session uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.channel_live_sessions s
    join public.orgs o on o.id = s.org_id and o.deleted_at is null
    join public.channels c on c.id = s.channel_id and c.org_id = s.org_id and c.deleted_at is null
    join public.accounts a on a.org_id = s.org_id and a.auth_user_id = p_user
      and a.deleted_at is null and a.status = 'active'
    join public.profiles p on p.account_id = a.id and p.org_id = s.org_id and p.deleted_at is null
    where s.id = p_session and s.deleted_at is null and s.provider = 'zoom'
      and s.status in ('starting', 'live')
      and (p.id = s.started_by_profile_id
        or public.has_org_permission_for_user(s.org_id, p_user, 'sessions.host')
        or (
        p.kind = 'educator' and exists (
          select 1 from public.channel_members m where m.org_id = s.org_id
            and m.channel_id = s.channel_id and m.profile_id = p.id and m.deleted_at is null
        )
      ))
  );
$$;
