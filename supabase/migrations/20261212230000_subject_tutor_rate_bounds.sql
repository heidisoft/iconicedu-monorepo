alter table public.tutoring_rate_bounds
  add column subject_id uuid references public.org_subject_catalog(id) on delete restrict;

alter table public.tutoring_rate_bounds
  drop constraint tutoring_rate_bounds_org_id_currency_effective_from_key;

create unique index tutoring_rate_bounds_effective_key
  on public.tutoring_rate_bounds (org_id, currency, subject_id, effective_from)
  nulls not distinct;

create index tutoring_rate_bounds_subject_lookup
  on public.tutoring_rate_bounds (org_id, subject_id, currency, effective_from desc);

comment on column public.tutoring_rate_bounds.subject_id is
  'Subject-specific tutor rate bounds. Null rows are legacy organization defaults.';
