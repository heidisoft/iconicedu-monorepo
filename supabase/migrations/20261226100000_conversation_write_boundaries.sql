-- Conversations are written only by apps/api (ADR-004, ADR-028 §4).
--
-- Until now a signed-in browser could write these tables directly, and the policies
-- were loose: every tutor counted as a manager of every conversation, so a tutor could
-- add themselves to a private direct message; anyone in a conversation could delete the
-- text of someone else's message; read-only observers could start and delete threads;
-- a suspended account could still post. apps/api writes with the service role and checks
-- access itself, and no released app writes these tables, so the direct path is removed
-- rather than repaired. Reading is unchanged for anyone who could read by membership,
-- supervision, observation or review.
--
-- People still write what is only theirs: message_saves, channel_read_state,
-- thread_read_state and scheduled_messages.

do $$
declare
  v_table text;
  v_policy record;
begin
  for v_table in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'r'
       and (
         c.relname in (
           'channels', 'channel_members', 'channel_capabilities', 'channel_files',
           'channel_media', 'messages', 'threads', 'thread_participants',
           'support_thread_assignments', 'learning_space_channels'
         )
         -- Every payload table, reactions and pins; not a person's own saved messages.
         or (c.relname like 'message\_%' and c.relname <> 'message_saves')
       )
  loop
    -- Each of these tables has its own SELECT policies, so nothing that reads by
    -- membership depends on the ALL policies dropped here.
    for v_policy in
      select p.polname
        from pg_policy p
       where p.polrelid = format('public.%I', v_table)::regclass
         and p.polcmd <> 'r'
    loop
      execute format('drop policy %I on public.%I', v_policy.polname, v_table);
    end loop;
    execute format(
      'revoke insert, update, delete, truncate on public.%I from public, anon, authenticated',
      v_table
    );
  end loop;
end;
$$;

-- Only an active account may act in a conversation. A guardian may act for a student
-- whose own account is still only invited, so it is the caller's account that counts.
create or replace function public.is_active_org_member(_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.accounts a
    where a.org_id = _org_id
      and a.auth_user_id = auth.uid()
      and a.status = 'active'
      and a.deleted_at is null
  );
$$;

revoke all on function public.is_active_org_member(uuid) from public, anon;
grant execute on function public.is_active_org_member(uuid) to authenticated, service_role;

create or replace function public.can_post_to_channel_as_profile(
  _org_id uuid,
  _channel_id uuid,
  _profile_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_active_org_member(_org_id)
    and public.can_act_as_profile(_org_id, _profile_id)
    and exists (
      select 1
      from public.channels ch
      where ch.id = _channel_id
        and ch.org_id = _org_id
        and ch.status = 'active'
        and ch.deleted_at is null
        and (
          exists (
            select 1
            from public.channel_members cm
            where cm.org_id = _org_id
              and cm.channel_id = _channel_id
              and cm.profile_id = _profile_id
              and cm.deleted_at is null
          )
          or ch.purpose = 'support'
          or ch.visibility = 'public'
          or public.can_operationally_post_to_classroom_channel(
            _org_id,
            _channel_id,
            _profile_id
          )
        )
    );
$$;

-- A person may update their own account row (phone, contact channels), and that row also
-- holds what they are allowed to be. Until now they could set their own primary_role to
-- 'owner', which opened every family's support questions, or undo their own suspension.
create or replace function public.guard_account_authority_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Direct requests only: apps/api (service role) and definer functions decide for
  -- themselves who may change these.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if new.id is distinct from old.id
    or new.org_id is distinct from old.org_id
    or new.auth_user_id is distinct from old.auth_user_id
    or new.primary_role is distinct from old.primary_role
    or new.role_status is distinct from old.role_status
    or new.deleted_at is distinct from old.deleted_at
    or (
      new.status is distinct from old.status
      -- Accepting an invitation by signing in.
      and not (old.status = 'invited' and new.status = 'active')
    )
  then
    raise exception 'Role, status and ownership of an account cannot be changed directly'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger guard_account_authority_columns
  before update on public.accounts
  for each row execute function public.guard_account_authority_columns();
