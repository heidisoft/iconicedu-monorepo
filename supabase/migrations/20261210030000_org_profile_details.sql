-- Organization details staff edit on Admin → Settings → General: how families and
-- staff reach the organization, and the timezone it works in. All optional.
-- Writes go through apps/api (settings.manage); RLS on public.orgs is unchanged.

alter table public.orgs
  add column contact_email text,
  add column contact_phone text,
  add column website_url text,
  add column address text,
  add column timezone text;

alter table public.orgs
  add constraint orgs_contact_email_format
    check (contact_email is null or contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add constraint orgs_contact_phone_length
    check (contact_phone is null or char_length(contact_phone) between 3 and 40),
  add constraint orgs_website_url_https
    check (website_url is null or website_url ~* '^https?://'),
  add constraint orgs_address_length
    check (address is null or char_length(address) <= 500),
  add constraint orgs_timezone_length
    check (timezone is null or char_length(timezone) between 1 and 64);

comment on column public.orgs.contact_email is 'Where families and staff reach the organization.';
comment on column public.orgs.timezone is 'IANA timezone the organization works in; separate from the billing timezone.';
