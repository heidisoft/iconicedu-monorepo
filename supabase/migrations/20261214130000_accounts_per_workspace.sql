-- A person can belong to several workspaces (organizations), with one account in each.
-- The helpers assumed a single account: current_account_id() returned whichever row came
-- first, so a second workspace could hide the person's own data in the other or stamp
-- records with the wrong account. Access checks now consider all of the caller's
-- accounts, and stamps use the account in the row's own workspace. Nothing changes for
-- people with one account.

create or replace function public.current_account_ids()
returns uuid[]
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(array_agg(a.id), '{}'::uuid[])
  from public.accounts a
  where a.auth_user_id = auth.uid()
    and a.deleted_at is null
$function$;

create or replace function public.current_account_id_in_org(_org_id uuid)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
  select a.id
  from public.accounts a
  where a.auth_user_id = auth.uid()
    and a.org_id = _org_id
    and a.deleted_at is null
  limit 1
$function$;

-- Where no workspace is known, the person's first one, rather than an arbitrary row.
create or replace function public.current_account_id()
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
  select a.id
  from public.accounts a
  where a.auth_user_id = auth.uid()
    and a.deleted_at is null
  order by a.created_at, a.id
  limit 1
$function$;

create or replace function public.set_created_by()
returns trigger
language plpgsql
as $function$
begin
  if new.created_by is null then
    new.created_by = coalesce(
      public.current_account_id_in_org((to_jsonb(new) ->> 'org_id')::uuid),
      public.current_account_id()
    );
  end if;
  return new;
end;
$function$;

create or replace function public.set_updated_by()
returns trigger
language plpgsql
as $function$
begin
  new.updated_by = coalesce(
    public.current_account_id_in_org((to_jsonb(new) ->> 'org_id')::uuid),
    public.current_account_id()
  );
  new.updated_at = now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.can_access_message(_message_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.messages m
    join public.channels c on c.id = m.channel_id
    where m.id = _message_id
      and m.deleted_at is null
      and c.deleted_at is null
      and (
        (
          (
            public.is_channel_member(m.channel_id)
            or (
              c.purpose = 'support'
              and public.is_org_member(m.org_id)
            )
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
        or (
          c.purpose = 'support'
          and exists (
            select 1
            from public.accounts a
            left join public.user_roles ur
              on ur.org_id = a.org_id
             and ur.account_id = a.id
             and ur.role_key in ('owner', 'admin', 'staff')
             and ur.deleted_at is null
            left join public.profiles p
              on p.org_id = a.org_id
             and p.account_id = a.id
             and p.deleted_at is null
            where a.org_id = m.org_id
              and a.auth_user_id = auth.uid()
              and a.deleted_at is null
              and (
                ur.id is not null
                or p.kind = 'staff'
                or a.primary_role in ('owner', 'admin', 'staff')
              )
          )
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_supervise_channel(_channel_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.channels c
    join public.channel_members cm
      on cm.channel_id = c.id
     and cm.deleted_at is null
    join public.profiles p
      on p.id = cm.profile_id
     and p.deleted_at is null
    join public.accounts child_account
      on child_account.id = p.account_id
     and child_account.deleted_at is null
    join public.family_links fl
      on fl.org_id = c.org_id
     and fl.child_account_id = child_account.id
     and fl.deleted_at is null
    where c.id = _channel_id
      and c.deleted_at is null
      and c.kind in ('dm', 'group_dm')
      and fl.guardian_account_id = any(public.current_account_ids())
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_staff_observe_message(_message_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.messages m
    where m.id = _message_id
      and m.deleted_at is null
      and public.can_staff_observe_channel(m.channel_id)
      and (
        m.visibility_type = 'all'
        or (
          m.visibility_type = 'sender-only'
          and public.is_profile_owner(m.sender_profile_id)
        )
        or (
          m.visibility_type = 'recipient-only'
          and exists (
            select 1 from public.profiles p
            where p.id = m.visibility_user_id
              and p.account_id = any(public.current_account_ids())
              and p.deleted_at is null
          )
        )
        or (
          m.visibility_type = 'specific-users'
          and exists (
            select 1 from public.profiles p
            where p.id = any(coalesce(m.visibility_user_ids, '{}'::uuid[]))
              and p.account_id = any(public.current_account_ids())
              and p.deleted_at is null
          )
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.account_created_by_current(_account_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.accounts a
    where a.id = _account_id
      and a.created_by = any(public.current_account_ids())
      and a.deleted_at is null
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_act_as_profile(_org_id uuid, _profile_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.profiles p
    where p.id = _profile_id
      and p.org_id = _org_id
      and p.deleted_at is null
      and (
        public.is_profile_owner(p.id)
        or exists (
          select 1
          from public.family_links fl
          where fl.org_id = _org_id
            and fl.child_account_id = p.account_id
            and fl.guardian_account_id = any(public.current_account_ids())
            and fl.deleted_at is null
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_profile_settings(target_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.profiles;
begin
  select * into p from public.profiles where id = target_id and deleted_at is null;
  if not found or not public.is_org_member(p.org_id) or not (
    p.account_id = any(public.current_account_ids()) or exists (
      select 1 from public.family_links fl where fl.child_account_id = p.account_id
      and fl.guardian_account_id = any(public.current_account_ids()) and fl.org_id = p.org_id and fl.deleted_at is null
    )
  ) then raise exception 'Access denied' using errcode = '42501'; end if;
  return jsonb_build_object(
    'profile', to_jsonb(p),
    'childAccount', case when p.kind = 'child' then (select jsonb_build_object('email', a.email, 'hasAuthAccount', a.auth_user_id is not null) from public.accounts a where a.id = p.account_id and a.org_id = p.org_id and a.deleted_at is null) end,
    'canEdit', public.can_edit_family_profile(target_id),
    'childDetails', (select to_jsonb(c) from public.child_profiles c where c.profile_id = p.id and c.deleted_at is null),
    'gradeLevel', (select g.grade_id from public.child_profile_grade_level g where g.profile_id = p.id and g.deleted_at is null limit 1),
    'canInvite', p.kind = 'child' and exists (select 1 from public.family_links fl where fl.child_account_id = p.account_id and fl.org_id = p.org_id and fl.guardian_account_id = any(public.current_account_ids()) and fl.deleted_at is null and (fl.permissions_scope is null or 'manage_children' = any(fl.permissions_scope))),
    'canRemove', p.kind = 'child' and exists (
      select 1 from public.family_links fl where fl.child_account_id = p.account_id
      and fl.org_id = p.org_id and fl.guardian_account_id = any(public.current_account_ids())
      and fl.deleted_at is null and (fl.permissions_scope is null or 'manage_children' = any(fl.permissions_scope))
    ),
    'removalBlocked',
      exists (select 1 from public.class_schedule_participants where profile_id = p.id and deleted_at is null)
      or exists (select 1 from public.learning_space_participants where profile_id = p.id and deleted_at is null)
      or exists (select 1 from public.family_links where child_account_id = p.account_id and org_id = p.org_id and guardian_account_id <> all(public.current_account_ids()) and deleted_at is null)
  );
end $function$;

CREATE OR REPLACE FUNCTION public.record_profile_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare previous jsonb; current_data jsonb; row_data jsonb; actor uuid;
begin
  if TG_OP <> 'INSERT' then previous := to_jsonb(old); end if;
  if TG_OP <> 'DELETE' then current_data := to_jsonb(new); end if;
  if previous is not distinct from current_data then return new; end if;
  row_data := coalesce(current_data, previous);
  actor := coalesce(public.current_account_id_in_org((row_data->>'org_id')::uuid), public.current_account_id());
  if actor is null and auth.role() = 'service_role' then
    actor := coalesce(nullif(current_setting('app.profile_actor_account_id', true), '')::uuid, (row_data->>'updated_by')::uuid, case when TG_OP = 'INSERT' then (row_data->>'created_by')::uuid end);
  end if;
  insert into public.profile_change_events(org_id, actor_account_id, entity_table, entity_id, operation, before_data, after_data)
  values ((row_data->>'org_id')::uuid, actor, TG_TABLE_NAME,
    coalesce((row_data->>'id')::uuid, (row_data->>'profile_id')::uuid), TG_OP, previous, current_data);
  return coalesce(new, old);
end $function$;

CREATE OR REPLACE FUNCTION public.can_edit_family_profile(target_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.can_edit_family_profile_as(target_id, public.current_account_id_in_org((select p.org_id from public.profiles p where p.id = target_id)));
$function$;

CREATE OR REPLACE FUNCTION public.remove_family_child(target_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.profiles; actor uuid;
begin
  select * into p from public.profiles where id = target_id and deleted_at is null for update;
  actor := public.current_account_id_in_org(p.org_id);
  if p.id is null or actor is null or p.kind <> 'child' or p.account_id = actor or not public.can_edit_family_profile(target_id)
    or not exists (select 1 from public.family_links where child_account_id = p.account_id and guardian_account_id = actor and org_id = p.org_id and deleted_at is null and (permissions_scope is null or 'manage_children' = any(permissions_scope)))
  then raise exception 'Access denied' using errcode = '42501'; end if;
  if exists (select 1 from public.class_schedule_participants where profile_id = target_id and deleted_at is null)
    or exists (select 1 from public.learning_space_participants where profile_id = target_id and deleted_at is null)
    or exists (select 1 from public.family_links where child_account_id = p.account_id and org_id = p.org_id and guardian_account_id <> actor and deleted_at is null)
  then raise exception 'Contact support: child has class assignments or another guardian' using errcode = '23503'; end if;
  update public.profiles set deleted_at = now(), deleted_by = actor, updated_at = now(), updated_by = actor where id = target_id;
  update public.family_links set deleted_at = now(), deleted_by = actor, updated_at = now(), updated_by = actor
    where child_account_id = p.account_id and org_id = p.org_id and deleted_at is null;
end $function$;

alter policy "accounts select self or admin" on public.accounts
  using (((deleted_at IS NULL) AND ((id = any(public.current_account_ids())) OR is_org_admin(org_id))));

alter policy "accounts update self or admin" on public.accounts
  using (((deleted_at IS NULL) AND ((id = any(public.current_account_ids())) OR is_org_admin(org_id))))
  with check (((deleted_at IS NULL) AND ((id = any(public.current_account_ids())) OR is_org_admin(org_id))));

alter policy "channel read state all self" on public.channel_read_state
  using (((deleted_at IS NULL) AND (account_id = any(public.current_account_ids()))))
  with check (((deleted_at IS NULL) AND (account_id = any(public.current_account_ids()))));

alter policy "family link invites delete by creator or admin" on public.family_link_invites
  using (((deleted_at IS NULL) AND (is_org_admin(org_id) OR (created_by_account_id = any(public.current_account_ids())))));

alter policy "family link invites select by creator or admin" on public.family_link_invites
  using (((deleted_at IS NULL) AND (is_org_admin(org_id) OR (created_by_account_id = any(public.current_account_ids())) OR (accepted_by_account_id = any(public.current_account_ids())))));

alter policy "message reactions delete self or moderator" on public.message_reactions
  using (((deleted_at IS NULL) AND ((can_access_message(message_id) AND (account_id = any(public.current_account_ids()))) OR has_org_permission(org_id, 'messages.moderate'::text))));

alter policy "message reactions insert self" on public.message_reactions
  with check (((deleted_at IS NULL) AND can_access_message(message_id) AND (account_id = any(public.current_account_ids()))));

alter policy "notification preference scopes all self guardian or admin" on public.notification_preference_scopes
  using (((deleted_at IS NULL) AND (is_profile_owner(profile_id) OR is_org_admin(org_id) OR (EXISTS ( SELECT 1
   FROM (profiles cp
     JOIN family_links fl ON (((fl.child_account_id = cp.account_id) AND (fl.deleted_at IS NULL))))
  WHERE ((cp.id = notification_preference_scopes.profile_id) AND (cp.org_id = notification_preference_scopes.org_id) AND (cp.deleted_at IS NULL) AND (fl.guardian_account_id = any(public.current_account_ids()))))))))
  with check (((deleted_at IS NULL) AND (is_profile_owner(profile_id) OR is_org_admin(org_id) OR (EXISTS ( SELECT 1
   FROM (profiles cp
     JOIN family_links fl ON (((fl.child_account_id = cp.account_id) AND (fl.deleted_at IS NULL))))
  WHERE ((cp.id = notification_preference_scopes.profile_id) AND (cp.org_id = notification_preference_scopes.org_id) AND (cp.deleted_at IS NULL) AND (fl.guardian_account_id = any(public.current_account_ids()))))))));

alter policy "notification preferences all self guardian or admin" on public.notification_preferences
  using (((deleted_at IS NULL) AND (is_profile_owner(profile_id) OR is_org_admin(org_id) OR (EXISTS ( SELECT 1
   FROM (profiles cp
     JOIN family_links fl ON (((fl.child_account_id = cp.account_id) AND (fl.deleted_at IS NULL))))
  WHERE ((cp.id = notification_preferences.profile_id) AND (cp.org_id = notification_preferences.org_id) AND (cp.deleted_at IS NULL) AND (fl.guardian_account_id = any(public.current_account_ids()))))))))
  with check (((deleted_at IS NULL) AND (is_profile_owner(profile_id) OR is_org_admin(org_id) OR (EXISTS ( SELECT 1
   FROM (profiles cp
     JOIN family_links fl ON (((fl.child_account_id = cp.account_id) AND (fl.deleted_at IS NULL))))
  WHERE ((cp.id = notification_preferences.profile_id) AND (cp.org_id = notification_preferences.org_id) AND (cp.deleted_at IS NULL) AND (fl.guardian_account_id = any(public.current_account_ids()))))))));

alter policy "user roles select self" on public.user_roles
  using (((deleted_at IS NULL) AND (account_id = any(public.current_account_ids()))));
