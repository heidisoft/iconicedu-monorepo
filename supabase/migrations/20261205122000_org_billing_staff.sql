alter table public.accounts
  add constraint accounts_org_id_id_key unique (org_id, id);

create table public.org_billing_staff (
  org_id uuid not null,
  account_id uuid not null,
  primary key (org_id, account_id),
  foreign key (org_id, account_id) references public.accounts(org_id, id) on delete cascade
);

alter table public.org_billing_staff enable row level security;
revoke all on public.org_billing_staff from public, anon, authenticated, service_role;
grant select on public.org_billing_staff to service_role;
