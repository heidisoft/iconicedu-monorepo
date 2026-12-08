-- Tenant billing rules (REQ-013) and per-subject class offerings (TASK-001).
-- Both are effective-dated: a change is a new row and never rewrites the past.
-- Column defaults are the platform defaults; currency and billing timezone have
-- none, so an organization cannot quote or book until staff publish settings.

create table public.org_billing_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  effective_from date not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  billing_timezone text not null check (btrim(billing_timezone) <> ''),
  self_hold_minutes integer not null default 20 check (self_hold_minutes between 5 and 120),
  staff_hold_hours integer not null default 48 check (staff_hold_hours between 1 and 168),
  notice_window_days integer not null default 5 check (notice_window_days between 0 and 31),
  completion_cutoff_days integer not null default 3 check (completion_cutoff_days between 0 and 14),
  due_window_days integer not null default 10 check (due_window_days between 0 and 60),
  grace_period_days integer not null default 7 check (grace_period_days between 0 and 60),
  refund_target_business_days integer not null default 5
    check (refund_target_business_days between 1 and 30),
  payment_allowance_weeks integer not null default 1
    check (payment_allowance_weeks between 0 and 8),
  month_end_review text not null default 'staff_review'
    check (month_end_review in ('auto_send', 'staff_review')),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, created_by_account_id) references public.accounts(org_id, id) on delete restrict,
  unique (org_id, effective_from)
);

create table public.tutoring_class_offerings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  -- Null is the organization-wide offering used for subjects without their own.
  subject_id uuid,
  effective_from date not null,
  duration_minutes integer not null check (duration_minutes between 15 and 240),
  base_minutes integer not null check (base_minutes between 15 and 240),
  booking_horizon_weeks integer not null default 8 check (booking_horizon_weeks between 1 and 26),
  min_notice_hours integer not null default 24 check (min_notice_hours between 0 and 336),
  cancellation_cutoff_hours integer not null default 24
    check (cancellation_cutoff_hours between 0 and 336),
  late_cancellation_billable boolean not null default true,
  no_show_billable boolean not null default true,
  default_payment_option text not null
    check (default_payment_option in ('lesson_credit', 'pay_after')),
  allowed_first_purchases text[] not null
    check (
      cardinality(allowed_first_purchases) > 0
      and allowed_first_purchases <@ array['first_lesson', 'rest_of_month', 'this_and_next_month', 'lesson_count']
    ),
  default_first_purchase text not null,
  first_purchase_lesson_count integer
    check (first_purchase_lesson_count is null or first_purchase_lesson_count between 1 and 52),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, subject_id) references public.org_subject_catalog(org_id, id),
  foreign key (org_id, created_by_account_id) references public.accounts(org_id, id) on delete restrict,
  constraint tutoring_class_offerings_default_allowed
    check (default_first_purchase = any(allowed_first_purchases)),
  constraint tutoring_class_offerings_lesson_count
    check (('lesson_count' = any(allowed_first_purchases)) = (first_purchase_lesson_count is not null)),
  constraint tutoring_class_offerings_effective_key
    unique nulls not distinct (org_id, subject_id, effective_from),
  unique (org_id, id)
);

alter table public.org_billing_settings enable row level security;
alter table public.tutoring_class_offerings enable row level security;
revoke all on public.org_billing_settings from public, anon, authenticated, service_role;
revoke all on public.tutoring_class_offerings from public, anon, authenticated, service_role;
grant select, insert on public.org_billing_settings to service_role;
grant select, insert on public.tutoring_class_offerings to service_role;
