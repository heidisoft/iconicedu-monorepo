-- TASK-027: discounts (REQ-014), tax (REQ-017) and receipt identity (REQ-013).
--
-- Discounts and tax are effective-dated rows in tutoring_pricing_settings, so
-- the one price resolver reads rates, margins, discounts and tax together:
--   organization_discount, subject_discount, classroom_discount, family_discount
--     amount + margin_unit ('fixed' minor units or 'percentage' basis points),
--     label = the reason shown to families (for example "Sibling discount").
--   tax_rate
--     amount = basis points (0 = no tax from that date), label = tax name,
--     tax_inclusive = whether prices already include the tax.
-- A change is a new row from a date; an amount of zero ends a discount.

alter table public.tutoring_pricing_settings
  add column billing_family_id uuid,
  add column label text check (label is null or char_length(btrim(label)) between 1 and 60),
  add column tax_inclusive boolean,
  add constraint tutoring_pricing_settings_billing_family_fkey
    foreign key (org_id, billing_family_id) references public.families(org_id, id) on delete restrict;

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_scope,
  add constraint tutoring_pricing_settings_scope check (
    (kind in ('subject_rate', 'subject_margin', 'subject_discount') and subject_id is not null and tutor_profile_id is null and classroom_id is null and billing_family_id is null)
    or (kind = 'tutor_rate' and subject_id is not null and tutor_profile_id is not null and classroom_id is null and billing_family_id is null)
    or (kind in ('classroom_rate', 'classroom_margin', 'classroom_discount') and subject_id is null and tutor_profile_id is null and classroom_id is not null and billing_family_id is null)
    or (kind in ('organization_margin', 'organization_discount', 'tax_rate') and subject_id is null and tutor_profile_id is null and classroom_id is null and billing_family_id is null)
    or (kind = 'family_discount' and subject_id is null and tutor_profile_id is null and classroom_id is null and billing_family_id is not null)
  );

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_margin_unit,
  add constraint tutoring_pricing_settings_margin_unit check (
    (kind in ('organization_margin', 'subject_margin', 'classroom_margin',
              'organization_discount', 'subject_discount', 'classroom_discount', 'family_discount')
      and margin_unit is not null and margin_unit in ('fixed', 'percentage'))
    or (kind in ('subject_rate', 'tutor_rate', 'classroom_rate', 'tax_rate') and margin_unit is null)
  ),
  add constraint tutoring_pricing_settings_percentage_bounds check (
    margin_unit is distinct from 'percentage'
    or kind in ('organization_margin', 'subject_margin', 'classroom_margin')
    or amount <= 10000
  ),
  add constraint tutoring_pricing_settings_tax check (
    (kind = 'tax_rate' and amount <= 10000 and tax_inclusive is not null and label is not null)
    or (kind <> 'tax_rate' and tax_inclusive is null)
  );

alter table public.tutoring_pricing_settings
  drop constraint tutoring_pricing_settings_effective_key,
  add constraint tutoring_pricing_settings_effective_key unique nulls not distinct
    (org_id, currency, kind, subject_id, tutor_profile_id, classroom_id, billing_family_id, effective_from);

create index if not exists tutoring_pricing_settings_family_idx
  on public.tutoring_pricing_settings (org_id, billing_family_id)
  where billing_family_id is not null;

-- Receipt identity and branding shown on documents, receipts and emails.
-- Effective-dated so an issued document keeps the identity of its issue date.
create table public.org_receipt_identities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete restrict,
  effective_from date not null,
  legal_name text not null check (char_length(btrim(legal_name)) between 1 and 200),
  address text not null check (char_length(btrim(address)) between 1 and 500),
  tax_id text check (tax_id is null or char_length(btrim(tax_id)) between 1 and 64),
  support_email text not null check (support_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  logo_url text check (logo_url is null or logo_url ~ '^https://'),
  created_by_account_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (org_id, created_by_account_id) references public.accounts(org_id, id) on delete restrict,
  unique (org_id, effective_from)
);

alter table public.org_receipt_identities enable row level security;
revoke all on public.org_receipt_identities from public, anon, authenticated, service_role;
grant select, insert on public.org_receipt_identities to service_role;
