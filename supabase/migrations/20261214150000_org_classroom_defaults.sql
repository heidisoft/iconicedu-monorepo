-- Classroom defaults: how a new classroom starts, set once per organization under
-- Admin → Settings → Classrooms.
--
-- * Live sessions: whether they start on, which providers admins may pick in the
--   classroom editor, and the default provider and mode. The default must create
--   rooms on demand (Daily or Zoom), because a classroom made from a confirmed
--   booking is joined without staff adding a link.
-- * Appearance: the colour and icon a new classroom starts with.
--
-- The meeting provider used to live on each class offering, a dated pricing
-- version, so switching providers looked like a price change and an offering
-- saved without one quietly made its subject unbookable. Booking now reads the
-- provider from here. tutoring_class_offerings.meeting_provider and meeting_mode
-- stay, unread, for a later migration to drop.
--
-- Service-role only, like the other organization settings tables: apps/api reads
-- and writes it.

create table public.org_classroom_defaults (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  live_sessions_enabled boolean not null default true,
  live_session_providers text[] not null default array['daily', 'zoom']::text[]
    check (
      cardinality(live_session_providers) > 0
      and live_session_providers <@ array['daily', 'zoom', 'jitsi', 'custom']::text[]
    ),
  meeting_provider text check (meeting_provider in ('daily', 'zoom')),
  meeting_mode text not null default 'video' check (meeting_mode in ('video', 'audio')),
  theme_key text not null default 'teal' check (theme_key in (
    'slate', 'gray', 'zinc', 'neutral', 'stone', 'amber', 'blue', 'cyan', 'emerald',
    'fuchsia', 'green', 'indigo', 'lime', 'orange', 'pink', 'purple', 'red', 'rose',
    'sky', 'teal', 'violet', 'yellow'
  )),
  icon_key text not null default 'sparkles' check (btrim(icon_key) <> ''),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  -- The default provider is one admins may pick.
  check (meeting_provider is null or meeting_provider = any (live_session_providers))
);

alter table public.org_classroom_defaults enable row level security;

revoke all on public.org_classroom_defaults
  from public, anon, authenticated, service_role;
grant select, insert, update on public.org_classroom_defaults to service_role;

-- Keep booking working: each organization starts with the provider its current
-- offering names (the organization-wide one first, then the newest).
insert into public.org_classroom_defaults (org_id, meeting_provider, meeting_mode)
select distinct on (offering.org_id)
       offering.org_id, offering.meeting_provider, offering.meeting_mode
  from public.tutoring_class_offerings offering
 where offering.meeting_provider is not null
   and offering.effective_from <= now()
 order by offering.org_id, (offering.subject_id is null) desc, offering.effective_from desc
on conflict (org_id) do nothing;

comment on column public.tutoring_class_offerings.meeting_provider is
  'Retired: booked classrooms use org_classroom_defaults.meeting_provider.';
comment on column public.tutoring_class_offerings.meeting_mode is
  'Retired: booked classrooms use org_classroom_defaults.meeting_mode.';
