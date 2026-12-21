-- ADR-031: one audit log for the whole product.
--
-- audit_actions names every action that may be recorded, with its category, who may
-- see it and how long it is kept. audit_events holds every recorded change. It is
-- append-only, readable only by the API (service role), and has no foreign keys to
-- organizations or accounts, so the record outlives what it describes.
--
-- The four older logs (org_audit_events, billing_audit_events, profile_change_events,
-- channel_live_session_audit_events) keep working for their existing writers and
-- readers. Each copies every new row into audit_events in the same transaction, and
-- their history is copied once here. Billing and live-session actions are prefixed
-- (billing.*, live_session.*); an action not in the catalog yet is added to it with
-- the most private defaults, so a billing write never fails for want of a catalog row.

-- 1. The catalog ---------------------------------------------------------------------

create table public.audit_actions (
  action text primary key
    check (action ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$'),
  category text not null
    check (category in ('access', 'billing', 'booking', 'classroom', 'integration',
                        'messaging', 'moderation', 'profile', 'safeguarding',
                        'security', 'staffing')),
  reason_required boolean not null default false,
  visible_to_subjects boolean not null default false,
  record_history boolean not null default true,
  retention text not null default 'standard'
    check (retention in ('standard', 'security', 'financial')),
  -- Reviewing someone's messages is never shown to them.
  constraint audit_actions_safeguarding_private
    check (category <> 'safeguarding' or not visible_to_subjects),
  constraint audit_actions_billing_financial
    check (category <> 'billing' or retention = 'financial')
);

comment on table public.audit_actions is
  'ADR-031: every action audit_events may record, its category, who may see it and how long it is kept.';

alter table public.audit_actions enable row level security;
revoke all on public.audit_actions from public, anon, authenticated, service_role;
grant select on public.audit_actions to service_role;

insert into public.audit_actions (action, category, visible_to_subjects, record_history) values
  -- Roles and organization rules.
  ('role.assigned', 'access', true, true),
  ('role.removed', 'access', true, true),
  ('custom_role.created', 'access', false, true),
  ('custom_role.updated', 'access', false, true),
  ('custom_role.deleted', 'access', false, true),
  ('custom_role.assigned', 'access', true, true),
  ('builtin_role.updated', 'access', false, true),
  ('builtin_role.reset', 'access', false, true),
  ('primary_owner.transferred', 'access', true, true),
  ('member_policies.updated', 'access', false, true),
  -- Moderation of members and messages.
  ('message.moderated', 'moderation', false, true),
  ('member.posting_paused', 'moderation', true, true),
  ('member.posting_resumed', 'moderation', true, true),
  ('member.suspended', 'moderation', true, true),
  ('member.unsuspended', 'moderation', true, true),
  -- Safeguarding: never shown to the person reviewed.
  ('conversation.audited', 'safeguarding', false, false),
  ('message_report.viewed', 'safeguarding', false, false),
  ('message_report.closed', 'safeguarding', false, false),
  -- Community and channels.
  ('community.post_approved', 'messaging', false, true),
  ('community.post_returned', 'messaging', false, true),
  ('community.published', 'messaging', false, true),
  ('community.unpublished', 'messaging', false, true),
  ('channel.created', 'messaging', false, true),
  ('channel.updated', 'messaging', false, true),
  ('channel.archived', 'messaging', false, true),
  ('channel.restored', 'messaging', false, true),
  ('channel.deleted', 'messaging', false, true),
  -- Classrooms and staffing.
  ('classroom_defaults.updated', 'classroom', false, true),
  ('staff_assignments.updated', 'staffing', false, true),
  ('staff_assignments.handed_over', 'staffing', true, true),
  ('staff_assignments.default_lead', 'staffing', false, true),
  ('staff_away.added', 'staffing', true, true),
  ('staff_away.removed', 'staffing', true, true),
  ('family_contact.updated', 'staffing', false, true),
  -- Profiles (copied from profile_change_events).
  ('profile.created', 'profile', true, true),
  ('profile.updated', 'profile', true, true),
  ('profile.deleted', 'profile', true, true),
  -- Reading the audit log itself.
  ('audit.exported', 'access', false, false);

-- Account security changes made through the API.
insert into public.audit_actions (action, category, visible_to_subjects, record_history, retention) values
  ('account.email_changed', 'security', true, true, 'security'),
  ('account.password_changed', 'security', true, true, 'security'),
  ('account.sessions_revoked', 'security', true, true, 'security');

-- Billing: money changes need a reason, are kept for 7 years, and the ones about a
-- family are shown to its guardians.
insert into public.audit_actions (action, category, reason_required, visible_to_subjects, record_history, retention)
select 'billing.' || name, 'billing', true, visible, true, 'financial'
from (values
  ('auto_reload_enabled', true), ('auto_reload_disabled', true),
  ('autopay_enabled', true), ('autopay_disabled', true),
  ('automatic_offer_published', false),
  ('billing_document_issued', true), ('billing_document_resent', true),
  ('billing_document_voided', true),
  ('billing_settings_published', false),
  ('booking_checkout_settled', true), ('booking_confirmed_with_credit', true),
  ('booking_payment_requested', true),
  ('class_offering_published', false),
  ('classroom_billing_activated', false),
  ('classroom_pricing_override_published', false),
  ('credit_refund_requested', true), ('credit_refund_approved', true),
  ('credit_refund_rejected', true), ('credit_refund_cancelled', true),
  ('credit_refund_paid_out', true), ('credit_refund_completed', true),
  ('discount_published', false),
  ('enrollment_changed', true), ('enrollment_withdrawal_refunded', true),
  ('extra_lesson_booked', true),
  ('family_payment_recorded', true), ('family_payment_reconciled', true),
  ('legacy_payment_recorded', true),
  ('ledger_purchase_posted', true), ('ledger_promotional_grant_posted', true),
  ('ledger_reservation_posted', true), ('ledger_release_posted', true),
  ('ledger_use_posted', true), ('ledger_refund_posted', true),
  ('ledger_applied_to_bill_posted', true), ('ledger_reversal_posted', true),
  ('ledger_staff_adjustment_posted', true),
  ('cover_up_credited', true), ('cover_up_confirmed', true), ('cover_up_scheduled', true),
  ('lesson_charge_recorded', true),
  ('lesson_join_overridden', false), ('lesson_outcome_resolved', true),
  ('offer_combination_published', false),
  ('past_due_decision', true),
  ('pay_after_approval_requested', true), ('pay_after_consent_recorded', true),
  ('pay_after_past_due_approved', true), ('pay_after_past_due_declined', true),
  ('payment_allowance_overridden', true),
  ('payment_method_removed', true),
  ('payment_option_switched', true),
  ('pricing_default_published', false),
  ('receipt_identity_published', false),
  ('reconciliation_difference_resolved', false),
  ('tax_rate_published', false), ('tax_rate_synced_from_stripe', false),
  ('tutor_booking_terms_published', false),
  ('tutor_cancellation_terms_submitted', false),
  ('tutor_cancellation_terms_approved', false),
  ('tutor_cancellation_terms_declined', false),
  ('tutor_classroom_rate_submitted', false),
  ('tutor_pay_currency_set', false), ('tutor_pay_fx_rate_set', false),
  ('tutor_pay_request_submitted', false), ('tutor_pay_request_approved', false),
  ('tutor_pay_request_declined', false),
  ('tutor_pay_timing_published', false),
  ('tutor_payout_recorded', false), ('tutor_payout_corrected', false),
  ('tutor_payout_voided', false),
  ('tutor_rate_bounds_published', false),
  ('tutor_rate_submitted', false), ('tutor_rate_approved', false),
  ('tutor_rate_declined', false),
  ('tutor_family_price_published', false), ('tutor_margin_published', false),
  ('lesson_cancelled', true), ('lesson_makeup_scheduled', true),
  ('introductory_guarantee_refund_requested', true),
  ('payment_provider_enabled', false), ('payment_provider_disabled', false),
  ('payment_provider_manual_configured', false),
  ('payment_provider_status_changed', false),
  ('payment_provider_stripe_api_key_connected', false),
  ('payment_provider_stripe_api_key_removed', false),
  ('payment_provider_stripe_publishable_key_set', false),
  ('payment_provider_stripe_publishable_key_removed', false)
) as seed(name, visible);

-- Live sessions (copied from channel_live_session_audit_events).
insert into public.audit_actions (action, category) values
  ('live_session.mute_participant', 'classroom'),
  ('live_session.end_session_for_all', 'classroom'),
  ('live_session.recording_started', 'classroom');

-- 2. The log -------------------------------------------------------------------------

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  -- Null only for account-level events outside any organization.
  org_id uuid,
  actor_kind text not null
    check (actor_kind in ('account', 'system', 'provider', 'job')),
  actor_account_id uuid,
  -- The role the actor acted in, where the writer knows it (staff, guardian, tutor...).
  actor_role text,
  -- The actor's name when it happened, so the log stays readable after a rename or
  -- an erasure.
  actor_label text,
  on_behalf_of_account_id uuid,
  action text not null references public.audit_actions(action),
  target_type text,
  target_id text,
  -- The family the change is about, so its guardians and staff can find it.
  family_id uuid,
  -- The people the change is about, who may see it in Your activity.
  subject_account_ids uuid[] not null default '{}',
  reason text,
  before_values jsonb,
  after_values jsonb,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object'),
  source text not null default 'api'
    check (source in ('web', 'mobile', 'api', 'webhook', 'job', 'database')),
  request_id text,
  constraint audit_events_account_actor
    check (actor_kind <> 'account' or actor_account_id is not null),
  constraint audit_events_target_pair
    check ((target_type is null) = (target_id is null))
);

comment on table public.audit_events is
  'ADR-031: append-only record of every change that matters, read only through the API.';

create index audit_events_org_time_idx
  on public.audit_events (org_id, occurred_at desc, id desc);
create index audit_events_target_idx
  on public.audit_events (target_type, target_id, occurred_at desc);
create index audit_events_family_idx
  on public.audit_events (family_id, occurred_at desc) where family_id is not null;
create index audit_events_actor_idx
  on public.audit_events (actor_account_id, occurred_at desc) where actor_account_id is not null;
create index audit_events_subjects_idx
  on public.audit_events using gin (subject_account_ids);
create index audit_events_action_idx on public.audit_events (action);
-- Billing reads its own past decisions by action and target (approvals, duplicates).
create index audit_events_org_action_target_idx
  on public.audit_events (org_id, action, target_id, occurred_at desc);

alter table public.audit_events enable row level security;
revoke all on public.audit_events from public, anon, authenticated, service_role;
grant select, insert on public.audit_events to service_role;

-- Append-only for every role. Only the retention and erasure functions below may
-- change rows, by setting app.audit_maintenance for their own transaction.
create or replace function public.reject_audit_event_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.audit_maintenance', true), '') = 'on' then
    if tg_level = 'STATEMENT' then return null; end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'audit_events is append-only' using errcode = '42501';
end;
$$;

create trigger audit_events_append_only
  before update or delete on public.audit_events
  for each row execute function public.reject_audit_event_change();
create trigger audit_events_no_truncate
  before truncate on public.audit_events
  for each statement execute function public.reject_audit_event_change();

-- 3. Helpers -------------------------------------------------------------------------

create or replace function public.audit_uuid(p_value text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then p_value::uuid
  end;
$$;

create or replace function public.audit_actor_label(p_org_id uuid, p_account_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(btrim(p.display_name), '')
    from public.profiles p
   where p.account_id = p_account_id
     and (p_org_id is null or p.org_id = p_org_id)
   order by p.deleted_at is not null, p.created_at
   limit 1;
$$;

-- The family a change is about: the target itself, or a billing row that belongs to
-- one, or an id the change carries.
create or replace function public.audit_family_for(
  p_target_type text,
  p_target_id text,
  p_values jsonb
)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.audit_uuid(p_target_id);
  v_family uuid;
  v_account uuid;
begin
  if p_target_type = 'family' then
    return v_id;
  end if;
  if v_id is not null then
    select id into v_family from public.families where id = v_id;
    if v_family is not null then return v_family; end if;
    select family_id into v_family from public.family_billing_accounts where id = v_id;
    if v_family is not null then return v_family; end if;
    select coalesce(
      (select billing_account_id from public.family_payments where id = v_id),
      (select billing_account_id from public.family_payment_methods where id = v_id),
      (select billing_account_id from public.billing_documents where id = v_id),
      (select billing_account_id from public.credit_refund_requests where id = v_id)
    ) into v_account;
    if v_account is not null then
      select family_id into v_family from public.family_billing_accounts where id = v_account;
      if v_family is not null then return v_family; end if;
    end if;
    select coalesce(
      (select billing_family_id from public.tutoring_enrollments where id = v_id),
      (select billing_family_id from public.booking_holds where id = v_id),
      (select billing_family_id from public.lesson_charges where id = v_id)
    ) into v_family;
    if v_family is not null then return v_family; end if;
  end if;
  if p_values is not null and jsonb_typeof(p_values) = 'object' then
    v_family := coalesce(
      public.audit_uuid(p_values->>'familyId'),
      public.audit_uuid(p_values->>'billingFamilyId')
    );
    if v_family is not null then return v_family; end if;
    v_account := public.audit_uuid(p_values->>'billingAccountId');
    if v_account is not null then
      select family_id into v_family from public.family_billing_accounts where id = v_account;
    end if;
  end if;
  return v_family;
end;
$$;

-- Keys that never belong in an audit record, whatever the writer passes.
create or replace function public.audit_scrub(p_values jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_values is null or jsonb_typeof(p_values) <> 'object' then p_values
    else p_values - array[
      'password', 'secret', 'token', 'apiKey', 'api_key', 'clientSecret',
      'client_secret', 'accessToken', 'refreshToken', 'webhookSecret',
      'cardNumber', 'cvc', 'body', 'text', 'messageText'
    ]
  end;
$$;

-- Every insert, from any writer: require a reason where the catalog says so, drop
-- secret fields, keep the actor's name, find the family, and count a targeted
-- account among the subjects.
create or replace function public.prepare_audit_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target uuid := public.audit_uuid(new.target_id);
begin
  -- A billing action built at run time that no migration declared is declared now,
  -- hidden from families, rather than failing the money change it records.
  if new.action like 'billing.%'
     and not exists (select 1 from public.audit_actions a where a.action = new.action) then
    perform public.declare_legacy_audit_action(new.action, 'billing');
  end if;
  if exists (
    select 1 from public.audit_actions a
     where a.action = new.action and a.reason_required
  ) and coalesce(btrim(new.reason), '') = '' then
    raise exception 'A reason is required for %', new.action using errcode = '23514';
  end if;
  new.actor_kind := coalesce(
    new.actor_kind, case when new.actor_account_id is null then 'system' else 'account' end);
  new.reason := nullif(btrim(new.reason), '');
  new.details := coalesce(public.audit_scrub(new.details), '{}'::jsonb);
  new.before_values := public.audit_scrub(new.before_values);
  new.after_values := public.audit_scrub(new.after_values);
  new.subject_account_ids := coalesce(new.subject_account_ids, '{}');
  if new.actor_label is null and new.actor_account_id is not null then
    new.actor_label := public.audit_actor_label(new.org_id, new.actor_account_id);
  end if;
  if new.family_id is null then
    new.family_id := public.audit_family_for(
      new.target_type, new.target_id, coalesce(new.after_values, new.before_values));
  end if;
  if new.target_type = 'account' and v_target is not null
     and not v_target = any(new.subject_account_ids) then
    new.subject_account_ids := new.subject_account_ids || v_target;
  end if;
  return new;
end;
$$;

create trigger audit_events_prepare
  before insert on public.audit_events
  for each row execute function public.prepare_audit_event();

-- The one way to write from the database. Every argument after p_action is optional.
create or replace function public.record_audit_event(
  p_org_id uuid,
  p_action text,
  p_actor_account_id uuid default null,
  p_target_type text default null,
  p_target_id text default null,
  p_details jsonb default '{}'::jsonb,
  p_reason text default null,
  p_before jsonb default null,
  p_after jsonb default null,
  p_family_id uuid default null,
  p_subject_account_ids uuid[] default '{}',
  p_actor_kind text default null,
  p_actor_role text default null,
  p_source text default 'database',
  p_request_id text default null,
  p_on_behalf_of_account_id uuid default null,
  p_occurred_at timestamptz default null,
  p_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  insert into public.audit_events (
    id, occurred_at, org_id, actor_kind, actor_account_id, actor_role,
    on_behalf_of_account_id, action, target_type, target_id, family_id,
    subject_account_ids, reason, before_values, after_values, details, source, request_id
  ) values (
    v_id,
    coalesce(p_occurred_at, now()),
    p_org_id,
    coalesce(p_actor_kind, case when p_actor_account_id is null then 'system' else 'account' end),
    p_actor_account_id,
    p_actor_role,
    p_on_behalf_of_account_id,
    p_action,
    p_target_type,
    p_target_id,
    p_family_id,
    coalesce(p_subject_account_ids, '{}'),
    p_reason,
    p_before,
    p_after,
    coalesce(p_details, '{}'::jsonb),
    p_source,
    p_request_id
  )
  on conflict (id) do nothing;
  return v_id;
end;
$$;

revoke all on function public.record_audit_event(uuid, text, uuid, text, text, jsonb, text, jsonb, jsonb, uuid, uuid[], text, text, text, text, uuid, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.record_audit_event(uuid, text, uuid, text, text, jsonb, text, jsonb, jsonb, uuid, uuid[], text, text, text, text, uuid, timestamptz, uuid)
  to service_role;
revoke all on function public.audit_family_for(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.audit_actor_label(uuid, uuid) from public, anon, authenticated;
revoke all on function public.prepare_audit_event() from public, anon, authenticated;

-- Older logs may carry actions no migration declared (some billing actions are built
-- at run time). They are declared on first use with the most private defaults.
create or replace function public.declare_legacy_audit_action(p_action text, p_category text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_actions (action, category, reason_required, visible_to_subjects, record_history, retention)
  values (p_action, p_category, false, false, true,
          case when p_category = 'billing' then 'financial' else 'standard' end)
  on conflict (action) do nothing;
$$;
revoke all on function public.declare_legacy_audit_action(text, text) from public, anon, authenticated;

-- 4. Copying the older logs ----------------------------------------------------------

create or replace function public.audit_from_org_event(e public.org_audit_events)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.declare_legacy_audit_action(e.action, 'access');
  perform public.record_audit_event(
    p_org_id => e.org_id,
    p_action => e.action,
    p_actor_account_id => e.actor_account_id,
    p_target_type => e.target_type,
    p_target_id => e.target_id,
    p_details => e.details,
    p_source => 'database',
    p_occurred_at => e.created_at,
    p_id => e.id
  );
end;
$$;

create or replace function public.audit_from_billing_event(e public.billing_audit_events)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action text := 'billing.' || e.action;
begin
  perform public.declare_legacy_audit_action(v_action, 'billing');
  perform public.record_audit_event(
    p_org_id => e.org_id,
    p_action => v_action,
    p_actor_account_id => e.actor_id,
    p_target_type => 'billing_record',
    p_target_id => e.target_id::text,
    p_details => jsonb_build_object('requestSource', e.request_source),
    p_reason => e.reason,
    p_before => e.before_values,
    p_after => e.after_values,
    p_actor_kind => case
      when e.actor_kind = 'stripe' then 'provider'
      when e.actor_kind = 'system' or e.actor_id is null then 'system'
      else 'account' end,
    p_actor_role => case when e.actor_kind in ('staff', 'guardian', 'tutor') then e.actor_kind end,
    p_source => case when e.actor_kind = 'stripe' then 'webhook' else 'api' end,
    p_occurred_at => e.created_at,
    p_id => e.id
  );
end;
$$;

-- Profile history stored whole rows; the audit log keeps only the fields that changed.
create or replace function public.audit_from_profile_change(e public.profile_change_events)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed text[];
  v_before jsonb;
  v_after jsonb;
  v_subject uuid := public.audit_uuid(coalesce(e.after_data, e.before_data)->>'account_id');
  v_ignored text[] := array['updated_at', 'updated_by', 'created_at', 'created_by'];
begin
  select coalesce(array_agg(key), '{}') into v_changed
    from (
      select key from jsonb_object_keys(coalesce(e.after_data, '{}'::jsonb)) key
      union
      select key from jsonb_object_keys(coalesce(e.before_data, '{}'::jsonb)) key
    ) keys
   where key <> all (v_ignored)
     and (e.before_data -> key) is distinct from (e.after_data -> key);
  if e.operation = 'UPDATE' and cardinality(v_changed) = 0 then
    return;
  end if;
  select jsonb_object_agg(key, e.before_data -> key) into v_before
    from unnest(v_changed) key where e.before_data ? key;
  select jsonb_object_agg(key, e.after_data -> key) into v_after
    from unnest(v_changed) key where e.after_data ? key;
  perform public.record_audit_event(
    p_org_id => e.org_id,
    p_action => case e.operation
      when 'INSERT' then 'profile.created'
      when 'DELETE' then 'profile.deleted'
      else 'profile.updated' end,
    p_actor_account_id => e.actor_account_id,
    p_target_type => e.entity_table,
    p_target_id => e.entity_id::text,
    p_details => jsonb_build_object('table', e.entity_table, 'fields', to_jsonb(v_changed)),
    p_before => case when e.operation = 'INSERT' then null else v_before end,
    p_after => case when e.operation = 'DELETE' then null else v_after end,
    p_subject_account_ids => case when v_subject is null then '{}'::uuid[] else array[v_subject] end,
    p_family_id => case when e.entity_table = 'families' then e.entity_id end,
    p_occurred_at => e.occurred_at,
    p_id => e.id
  );
end;
$$;

create or replace function public.audit_from_live_session_event(e public.channel_live_session_audit_events)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action text := 'live_session.' || regexp_replace(lower(e.action), '[^a-z0-9_]+', '_', 'g');
  v_actor uuid := (select account_id from public.profiles where id = e.actor_profile_id);
  v_subject uuid := (select account_id from public.profiles where id = e.target_profile_id);
begin
  perform public.declare_legacy_audit_action(v_action, 'classroom');
  perform public.record_audit_event(
    p_org_id => e.org_id,
    p_action => v_action,
    p_actor_account_id => v_actor,
    p_target_type => 'live_session',
    p_target_id => e.live_session_id::text,
    p_details => coalesce(e.metadata, '{}'::jsonb)
      || jsonb_build_object('channelId', e.channel_id, 'targetProfileId', e.target_profile_id),
    p_subject_account_ids => case when v_subject is null then '{}'::uuid[] else array[v_subject] end,
    p_occurred_at => e.occurred_at,
    p_id => e.id
  );
end;
$$;

revoke all on function public.audit_from_org_event(public.org_audit_events) from public, anon, authenticated;
revoke all on function public.audit_from_billing_event(public.billing_audit_events) from public, anon, authenticated;
revoke all on function public.audit_from_profile_change(public.profile_change_events) from public, anon, authenticated;
revoke all on function public.audit_from_live_session_event(public.channel_live_session_audit_events) from public, anon, authenticated;

create or replace function public.copy_to_audit_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  case tg_table_name
    when 'org_audit_events' then perform public.audit_from_org_event(new);
    when 'billing_audit_events' then perform public.audit_from_billing_event(new);
    when 'profile_change_events' then perform public.audit_from_profile_change(new);
    when 'channel_live_session_audit_events' then perform public.audit_from_live_session_event(new);
  end case;
  return new;
end;
$$;
revoke all on function public.copy_to_audit_events() from public, anon, authenticated;

create trigger org_audit_events_copy
  after insert on public.org_audit_events
  for each row execute function public.copy_to_audit_events();
create trigger billing_audit_events_copy
  after insert on public.billing_audit_events
  for each row execute function public.copy_to_audit_events();
create trigger profile_change_events_copy
  after insert on public.profile_change_events
  for each row execute function public.copy_to_audit_events();
create trigger channel_live_session_audit_events_copy
  after insert on public.channel_live_session_audit_events
  for each row execute function public.copy_to_audit_events();

-- History, oldest first.
select public.audit_from_org_event(e) from public.org_audit_events e order by e.created_at;
select public.audit_from_billing_event(e) from public.billing_audit_events e order by e.created_at;
select public.audit_from_profile_change(e) from public.profile_change_events e order by e.occurred_at;
select public.audit_from_live_session_event(e)
  from public.channel_live_session_audit_events e
 where e.deleted_at is null
 order by e.occurred_at;

-- 5. Retention -----------------------------------------------------------------------

create or replace function public.purge_expired_audit_events()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform set_config('app.audit_maintenance', 'on', true);
  delete from public.audit_events e
   using public.audit_actions a
   where a.action = e.action
     and e.occurred_at < now() - case a.retention
       when 'security' then interval '2 years'
       else interval '7 years' end;
  get diagnostics v_count = row_count;
  perform set_config('app.audit_maintenance', '', true);
  return v_count;
end;
$$;
revoke all on function public.purge_expired_audit_events() from public, anon, authenticated;

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'audit-event-retention') then
      perform cron.unschedule('audit-event-retention');
    end if;
    perform cron.schedule('audit-event-retention', '17 4 * * *',
      'select public.purge_expired_audit_events();');
  end if;
end
$do$;

-- 6. Erasure -------------------------------------------------------------------------

-- Keeps what happened, drops who it was: the bare account id stays, its name goes.
create or replace function public.erase_account_from_audit(p_account_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_name_keys text[] := array['name', 'fromName', 'toName', 'participants', 'displayName',
                              'firstName', 'lastName', 'email', 'phone'];
begin
  perform set_config('app.audit_maintenance', 'on', true);
  update public.audit_events
     set actor_label = case when actor_account_id = p_account_id then 'Deleted user' else actor_label end,
         subject_account_ids = array_remove(subject_account_ids, p_account_id),
         details = details - v_name_keys
   where actor_account_id = p_account_id
      or p_account_id = any(subject_account_ids)
      or on_behalf_of_account_id = p_account_id;
  get diagnostics v_count = row_count;
  perform set_config('app.audit_maintenance', '', true);
  return v_count;
end;
$$;
revoke all on function public.erase_account_from_audit(uuid) from public, anon, authenticated;
grant execute on function public.erase_account_from_audit(uuid) to service_role;
