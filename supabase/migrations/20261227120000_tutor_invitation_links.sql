-- ADR-032 Phase 3: a tutor's own invitation link.
--
-- A tutor with `invite_families` on issues their own tutor code and shares it as
-- `/t/<code>`. It is the same `tutor_booking_codes` row staff issue, so Book a
-- class narrows to the tutor and keeps every check. The link carries no academy,
-- so a tutor-issued code is unique across all academies, and each tutor has at
-- most one active one. Holds and bookings record the code they came through.

alter table public.tutor_booking_codes
  add column issued_by text not null default 'staff'
    check (issued_by in ('staff', 'tutor'));

comment on column public.tutor_booking_codes.issued_by is
  'Who issued the code: staff (typed into Book a class) or the tutor (shared as /t/<code>).';

-- `/t/<code>` names no academy: tutor-issued codes resolve on the code alone.
create unique index tutor_booking_codes_tutor_link_code_idx
  on public.tutor_booking_codes (code)
  where issued_by = 'tutor';

-- Issuing a new link revokes the old one, in the same transaction.
create unique index tutor_booking_codes_one_active_tutor_link_idx
  on public.tutor_booking_codes (org_id, tutor_profile_id)
  where issued_by = 'tutor' and revoked_at is null;

-- For the composite keys below.
alter table public.tutor_booking_codes
  add constraint tutor_booking_codes_org_id_id_key unique (org_id, id);

alter table public.booking_holds
  add column tutor_code_id uuid,
  add constraint booking_holds_tutor_code_fkey
    foreign key (org_id, tutor_code_id)
    references public.tutor_booking_codes (org_id, id) on delete restrict;

alter table public.tutoring_enrollments
  add column tutor_code_id uuid,
  add constraint tutoring_enrollments_tutor_code_fkey
    foreign key (org_id, tutor_code_id)
    references public.tutor_booking_codes (org_id, id) on delete restrict;

comment on column public.booking_holds.tutor_code_id is
  'The tutor code the family booked through, if any: attribution for reports.';
comment on column public.tutoring_enrollments.tutor_code_id is
  'The tutor code the family booked through, copied from the hold: attribution for reports.';

create index tutoring_enrollments_tutor_code_idx
  on public.tutoring_enrollments (org_id, tutor_code_id)
  where tutor_code_id is not null;

-- Shown to the tutor in their own activity.
insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  ('tutor_link.issued', 'access', true, true),
  ('tutor_link.revoked', 'access', true, true);
