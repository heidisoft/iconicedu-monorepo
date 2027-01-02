-- ADR-032: what tutors may do themselves, switched on by the academy for everyone, a
-- subject, a tutor, or a tutor in one subject.
--
-- tutor_option_rules holds dated rules for each option and scope. The most specific
-- scope with a rule in effect wins: tutor in a subject, then tutor, then subject, then
-- organization. enabled = false switches the option off for its scope even when a
-- wider scope has it on; enabled = null clears the scope, so the next wider one
-- decides again. With no rule at all, the option's default applies (in
-- packages/shared-types `TUTOR_OPTIONS`): what tutors could already do stays on, new
-- abilities stay off.
--
-- Append-only and service-role only, like tutoring_automatic_offers: apps/api reads
-- and writes it, checks `tutors.options`, and records each change in the audit log.

create table public.tutor_option_rules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  option text not null
    check (option in ('move_lessons', 'cancel_lessons', 'invite_families', 'extra_lessons')),
  scope text not null check (scope in ('organization', 'subject', 'tutor', 'tutor_subject')),
  subject_id uuid,
  tutor_profile_id uuid,
  -- true on, false off, null: no rule here, the next wider scope decides.
  enabled boolean,
  -- Per-option settings, checked by apps/api.
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  effective_from timestamptz not null default now(),
  -- Accounts, as in audit_events: kept when the account goes.
  created_by_account_id uuid,
  created_at timestamptz not null default now(),
  check (
    case scope
      when 'organization' then subject_id is null and tutor_profile_id is null
      when 'subject' then subject_id is not null and tutor_profile_id is null
      when 'tutor' then subject_id is null and tutor_profile_id is not null
      when 'tutor_subject' then subject_id is not null and tutor_profile_id is not null
    end
  ),
  -- Each pair is checked together, so no rule points into another organization.
  foreign key (org_id, subject_id)
    references public.org_subject_catalog (org_id, id) on delete cascade,
  foreign key (org_id, tutor_profile_id)
    references public.educator_profiles (org_id, profile_id) on delete cascade
);

create index tutor_option_rules_org_idx
  on public.tutor_option_rules (org_id, option, effective_from);
create index tutor_option_rules_tutor_idx
  on public.tutor_option_rules (org_id, tutor_profile_id)
  where tutor_profile_id is not null;

alter table public.tutor_option_rules enable row level security;
-- No policies: only the API reads and writes this.
revoke all on public.tutor_option_rules from public, anon, authenticated, service_role;
grant select, insert on public.tutor_option_rules to service_role;

comment on table public.tutor_option_rules is
  'ADR-032: dated rules for what tutors may do themselves, by option and scope; append-only.';

-- An organization that chose its own Admin set keeps the default's meaning: its admins
-- who change people can also say what tutors may do themselves.
update public.org_builtin_role_permissions
   set permissions = permissions || '["tutors.options"]'::jsonb, updated_at = now()
 where role_key = 'admin' and permissions ? 'users.update'
   and not permissions ? 'tutors.options';

-- Shown to the tutor a change is about, in their own activity.
insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  ('tutor_options.updated', 'access', true, true);
