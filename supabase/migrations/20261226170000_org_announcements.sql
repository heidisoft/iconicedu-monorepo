-- Every organization has an Announcements channel (ADR-028 §8, TASK-028).
--
-- It reaches parents, tutors and staff automatically, so a new parent sees the academy's
-- news on first login. Students are added only when staff choose to. Staff post; there
-- are no threads or reactions until someone switches them on.

create or replace function public.ensure_org_announcements(p_org_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  select id into v_id
    from public.channels
   where org_id = p_org_id and kind = 'channel' and purpose = 'announcements'
     and deleted_at is null
   order by created_at
   limit 1;
  if v_id is not null then
    return v_id;
  end if;

  insert into public.channels (
    org_id, kind, topic, description, icon_key, visibility, purpose, status,
    posting_policy_kind, allow_threads, allow_reactions, join_mode, audience_kinds,
    ui_theme_key, ui_defaults
  ) values (
    p_org_id, 'channel', 'Announcements', 'News from the academy.', 'megaphone',
    'private', 'announcements', 'active', 'staff-only', false, false, 'automatic',
    array['guardian', 'educator', 'staff']::public.profile_kind[], 'amber',
    jsonb_build_object(
      'themeKey', 'amber',
      'messageUiThemeKey', 'feed',
      'defaultRightPanelKey', 'channel_info',
      'defaultRightPanelOpen', false,
      'infoPanel', jsonb_build_object(
        'showMedia', false, 'showHeader', false, 'showDetails', false,
        'showMembers', false, 'showQuickActions', false, 'showHiddenQuickActions', false
      )
    )
  )
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.ensure_org_announcements(uuid) from public, anon, authenticated;
grant execute on function public.ensure_org_announcements(uuid) to service_role;

create or replace function public.create_org_announcements()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.ensure_org_announcements(new.id);
  return null;
end;
$$;
revoke all on function public.create_org_announcements() from public, anon, authenticated;

create trigger orgs_create_announcements
  after insert on public.orgs
  for each row execute function public.create_org_announcements();

select public.ensure_org_announcements(id) from public.orgs;
