-- ADR-040 §8: add-ons an organization switches on.
--
-- The core package (classrooms, live sessions, messaging, notifications, support and
-- message safety, booking and family billing, tutor pay, the audit log) is always on.
-- Each add-on below is off until an owner switches it on in Settings → Add-ons. A
-- missing row means off. Turning one off hides it and keeps its data. The API checks
-- the add-on on every endpoint it owns and answers 404 when it is off, and returns
-- the organization's add-ons with the caller's access so web and mobile follow it.
-- API-only, like the other organization settings.

create table public.org_add_ons (
  org_id uuid not null references public.orgs(id) on delete cascade,
  add_on text not null
    check (add_on in ('tutor_gifts', 'dedicated_staff', 'assessments',
                      'community_channels', 'parent_referrals')),
  enabled boolean not null,
  changed_at timestamptz not null default now(),
  -- Null when the system set it (the backfill below).
  changed_by_account_id uuid,
  primary key (org_id, add_on),
  foreign key (org_id, changed_by_account_id) references public.accounts (org_id, id)
);

alter table public.org_add_ons enable row level security;
revoke all on public.org_add_ons from anon, authenticated;

-- Assessments and parent referrals are already on main: an organization that has
-- used them keeps them. Gifts, dedicated staff and teams, and community channels are
-- new and start off.
insert into public.org_add_ons (org_id, add_on, enabled)
select org.id, 'assessments', true
  from public.orgs org
 where exists (select 1 from public.assessment_tests test where test.org_id = org.id)
    or exists (select 1 from public.assessment_deliveries delivery where delivery.org_id = org.id)
on conflict do nothing;

insert into public.org_add_ons (org_id, add_on, enabled)
select org.id, 'parent_referrals', true
  from public.orgs org
 where exists (select 1 from public.parent_referral_links link where link.org_id = org.id)
on conflict do nothing;

insert into public.audit_actions (action, category, visible_to_subjects, record_history)
values ('org_add_on.changed', 'access', false, true);
