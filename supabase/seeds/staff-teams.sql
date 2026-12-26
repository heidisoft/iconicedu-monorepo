-- ---------------------------------------------------------------------------
-- STAFF TEAMS SEED DATA (local testing, ADR-036)
-- ---------------------------------------------------------------------------
-- Loaded after basic-scenarios.sql on every `supabase db reset` (see [db.seed]
-- in supabase/config.toml), for ICONIC Academy (/i). Safe to run again.
--
-- Password for every seed user: Seed123!
--
-- People: three more staff, so home teams and specialist teams differ.
--   Grace L  iconicedudev+staff2@gmail.com  on both home teams
--   Priya N  iconicedudev+staff3@gmail.com  Billing team
--   Tomas W  iconicedudev+staff4@gmail.com  Payouts team
--
-- Teams (Admin -> Users -> Teams, behind enable-dedicated-staff):
--   North pod  Harold B, Grace L   Hines family and Denise R, with the two
--              classrooms they share (ELA with Ms Denise). The Hines family's
--              classrooms with Barbara Y are left off, so adding the family
--              to another team offers them ("Also look after their N
--              classrooms").
--   South pod  Marc F, Grace L     Klein family and Barbara Y, with the Klein
--              classrooms.
--   Billing    Priya N             Payments and invoices are routed here.
--   Payouts    Tomas W             Tutor pay is routed here.
--   The pods are Home pods, Billing and Payouts their own kinds (ADR-037), each with
--   the permissions its kind starts with. Billing ones mean only owners can change
--   who is on those two teams.
--
-- New families join North pod (the team for new families), and with no lead for new
-- families, whichever of Harold B and Grace L leads fewer families becomes their lead.
-- Parents to try it with (see "New families" below):
--   Nina P  iconicedudev+newparent@gmail.com   signed up, no child yet
--   Omar R  iconicedudev+newparent2@gmail.com  just added Lucia: Grace L leads
--   Ruth E  iconicedudev+newparent3@gmail.com  just added Theo: Grace L leads
--   Sara K  iconicedudev+newparent4@gmail.com  just added Min: Harold B leads
--
-- New tutors join South pod (the team for new tutors, ADR-036 §13): sign up and
-- finish onboarding as a tutor to see it. A tutor's teams are under Teams in
-- their row menu on Admin -> Users -> Tutors.
--
-- Harold B is the Klein family's lead, so Jessica K's open support request
-- (basic-scenarios.sql) is his. Moving it to Payments and invoices hands it to
-- Billing: Priya N and Harold B follow it and both are told.
--
-- Fixed ids start with d8 so they never collide with the other seeds.
-- ---------------------------------------------------------------------------

SELECT pg_catalog.set_config('search_path', 'extensions, public', false);

-- ===========================================================================
-- Staff: Grace L, Priya N, Tomas W
-- ===========================================================================

DROP TABLE IF EXISTS pg_temp.seed_staff;
CREATE TEMPORARY TABLE seed_staff (
  n int, email text, first_name text, last_name text, display_name text
);
INSERT INTO seed_staff VALUES
  (1, 'iconicedudev+staff2@gmail.com', 'Grace', 'Lim', 'Grace L'),
  (2, 'iconicedudev+staff3@gmail.com', 'Priya', 'Nair', 'Priya N'),
  (3, 'iconicedudev+staff4@gmail.com', 'Tomas', 'Weber', 'Tomas W');

-- Ids: auth user d8000000-...-00000000n001, identity n002, account n010,
-- profile n020, role n030.
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
SELECT '00000000-0000-0000-0000-000000000000',
       format('d8000000-0000-0000-0000-00000000%s001', n)::uuid,
       'authenticated', 'authenticated', email,
       crypt('Seed123!', gen_salt('bf')), now(), now(), now(),
       '{"provider":"email","providers":["email"]}', '{}', '', '', '', ''
  FROM seed_staff
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.identities (
  provider_id, user_id, identity_data, provider,
  last_sign_in_at, created_at, updated_at, id
)
SELECT email, format('d8000000-0000-0000-0000-00000000%s001', n)::uuid,
       jsonb_build_object(
         'sub', format('d8000000-0000-0000-0000-00000000%s001', n), 'email', email),
       'email', now(), now(), now(),
       format('d8000000-0000-0000-0000-00000000%s002', n)::uuid
  FROM seed_staff
ON CONFLICT (provider, provider_id) DO NOTHING;

INSERT INTO public.accounts (
  id, org_id, auth_user_id, email, email_verified, email_verified_at,
  preferred_contact_channels, status, primary_role, role_status, onboarding_completed_at,
  created_by, updated_by
)
SELECT format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s001', n)::uuid, email, true, now(),
       '{email}', 'active', 'staff', 'active', now(),
       'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
  FROM seed_staff
ON CONFLICT DO NOTHING;

INSERT INTO public.profiles (
  id, org_id, account_id, kind, display_name, first_name, last_name,
  avatar_source, avatar_seed, timezone, locale, status, ui_theme_key,
  created_by, updated_by
)
SELECT format('d8000000-0000-0000-0000-00000000%s020', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       'staff', display_name, first_name, last_name,
       'seed', format('d8000000-0000-0000-0000-00000000%s010', n), 'America/New_York',
       'en-US', 'active', 'indigo',
       'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
  FROM seed_staff
ON CONFLICT DO NOTHING;

UPDATE public.accounts a
   SET active_profile_id = format('d8000000-0000-0000-0000-00000000%s020', s.n)::uuid
  FROM seed_staff s
 WHERE a.id = format('d8000000-0000-0000-0000-00000000%s010', s.n)::uuid
   AND a.active_profile_id IS NULL;

INSERT INTO public.user_roles (id, org_id, account_id, role_key, assigned_by, created_by)
SELECT format('d8000000-0000-0000-0000-00000000%s030', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid, 'staff',
       'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
  FROM seed_staff
ON CONFLICT DO NOTHING;

-- ===========================================================================
-- Teams
-- ===========================================================================

INSERT INTO public.staff_teams (id, org_id, name, description, created_by) VALUES
  ('d8000000-0000-0000-0000-000000000101', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'North pod', 'Looks after the Hines family and Denise R.',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000102', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'South pod', 'Looks after the Klein family and Barbara Y.',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000103', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'Billing', 'Charges, invoices and refunds.',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000104', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'Payouts', 'Tutor pay and payout details.',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

-- Kinds, with the permissions each kind starts with (ADR-037). Stored only: they give no
-- access yet. Shown under "What it may do" on each team's page.
UPDATE public.staff_teams AS t
   SET kind = v.kind, permissions = v.permissions
  FROM (VALUES
    ('d8000000-0000-0000-0000-000000000101'::uuid, 'home',
     ARRAY['classrooms.view', 'messages.view', 'support.answer', 'users.view']),
    ('d8000000-0000-0000-0000-000000000102'::uuid, 'home',
     ARRAY['classrooms.view', 'messages.view', 'support.answer', 'users.view']),
    ('d8000000-0000-0000-0000-000000000103'::uuid, 'billing',
     ARRAY['users.view', 'billing.view', 'billing.operate']),
    ('d8000000-0000-0000-0000-000000000104'::uuid, 'payouts',
     ARRAY['users.view', 'billing.view'])
  ) AS v (id, kind, permissions)
 WHERE t.id = v.id;

-- Members. Harold B ca5949ee…, Marc F bc6c30e6…; the new staff from above.
INSERT INTO public.staff_team_members (id, org_id, team_id, staff_profile_id, created_by)
VALUES
  ('d8000000-0000-0000-0000-000000000201', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000101', 'ca5949ee-ce1e-4290-9a7d-7e66d6cce106',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000202', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000101', 'd8000000-0000-0000-0000-000000001020',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000203', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000102', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000204', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000102', 'd8000000-0000-0000-0000-000000001020',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000205', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000103', 'd8000000-0000-0000-0000-000000002020',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000206', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000104', 'd8000000-0000-0000-0000-000000003020',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

-- Home teams: Hines family (82d8a661…) and Denise R (20153b53…) on North pod,
-- Klein family (0365ccc2…) and Barbara Y (f59bebaa…) on South pod.
INSERT INTO public.staff_team_families (id, org_id, team_id, family_id, created_by) VALUES
  ('d8000000-0000-0000-0000-000000000301', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000101', '82d8a661-9845-420b-aeaf-775ebd2dc33e',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000302', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000102', '0365ccc2-e2d8-49c1-a20a-ef1308c81681',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

INSERT INTO public.staff_team_tutors (id, org_id, team_id, tutor_profile_id, created_by) VALUES
  ('d8000000-0000-0000-0000-000000000311', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000101', '20153b53-c8b9-4558-8472-146bedb9f76b',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000312', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000102', 'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

-- Classrooms. North pod: the Hines family's ELA with Ms Denise (610767ff…,
-- 8d5aebc8…). South pod: the Klein classrooms (33290b98…, f12255fe…).
INSERT INTO public.staff_team_classrooms (id, org_id, team_id, learning_space_id, created_by)
VALUES
  ('d8000000-0000-0000-0000-000000000401', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000101', '610767ff-c750-4f61-8679-c91ebaa2e3a1',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000402', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000101', '8d5aebc8-db62-44be-b619-5728fa4673ed',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000403', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000102', '33290b98-da43-419b-b223-323270261796',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('d8000000-0000-0000-0000-000000000404', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd8000000-0000-0000-0000-000000000102', 'f12255fe-5c80-4d06-81d9-b5b93503364a',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

-- Support routing: Payments and invoices to Billing, Tutor pay to Payouts.
INSERT INTO public.support_category_teams (org_id, category, team_id, updated_by) VALUES
  ('6d121c93-6deb-4130-8fb0-fb449999d21b', 'billing',
   'd8000000-0000-0000-0000-000000000103', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'),
  ('6d121c93-6deb-4130-8fb0-fb449999d21b', 'tutor_pay',
   'd8000000-0000-0000-0000-000000000104', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

-- New families join North pod (ADR-036 §11): sign up a parent and add a child to see it.
INSERT INTO public.default_family_teams (org_id, team_id, chosen_by) VALUES
  ('6d121c93-6deb-4130-8fb0-fb449999d21b', 'd8000000-0000-0000-0000-000000000101',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

-- New tutors join South pod (ADR-036 §13).
INSERT INTO public.default_tutor_teams (org_id, team_id, chosen_by) VALUES
  ('6d121c93-6deb-4130-8fb0-fb449999d21b', 'd8000000-0000-0000-0000-000000000102',
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

-- Harold B leads the Klein family, so Jessica K's questions are his until they
-- move to a routed category.
INSERT INTO public.staff_assignments (id, org_id, staff_profile_id, role, family_id, created_by)
SELECT 'd8000000-0000-0000-0000-000000000501', '6d121c93-6deb-4130-8fb0-fb449999d21b',
       'ca5949ee-ce1e-4290-9a7d-7e66d6cce106', 'lead', '0365ccc2-e2d8-49c1-a20a-ef1308c81681',
       'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
 WHERE NOT EXISTS (
   SELECT 1 FROM public.staff_assignments
    WHERE family_id = '0365ccc2-e2d8-49c1-a20a-ef1308c81681' AND role = 'lead'
      AND ended_at IS NULL
 );

-- ===========================================================================
-- New families (ADR-036 §11–§12)
-- ===========================================================================
-- Nina P has signed up but not added a child yet, so signing in lands on the
-- "add your first child" step. Adding one makes her family, which joins North
-- pod and gets a lead from it, and she is told who her contact is.
--
-- Omar R, Ruth E and Sara K have just done that. Their families are made here
-- and run through the same database steps the app uses, in order, so the
-- leads show the rule: fewest families first, ties by name. Grace L (0) leads
-- Omar R's family, Grace L again for Ruth E's (1 each, by name), then Harold B
-- (Grace L now 2). Seeding sends no notices, but each parent sees their lead as
-- Your contact.
--
-- Ids: parent auth user d8...0000000n001, identity n002, account n010,
-- profile n020, role n030, onboarding n040; child account n110, profile n120,
-- grade n121; family n200, link n210.

DROP TABLE IF EXISTS pg_temp.seed_parents;
CREATE TEMPORARY TABLE seed_parents (
  n int, email text, first_name text, last_name text, child_name text, has_child boolean
);
INSERT INTO seed_parents VALUES
  (4, 'iconicedudev+newparent@gmail.com', 'Nina', 'Patel', NULL, false),
  (5, 'iconicedudev+newparent2@gmail.com', 'Omar', 'Reyes', 'Lucia', true),
  (6, 'iconicedudev+newparent3@gmail.com', 'Ruth', 'Evans', 'Theo', true),
  (7, 'iconicedudev+newparent4@gmail.com', 'Sara', 'Kim', 'Min', true);

INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
SELECT '00000000-0000-0000-0000-000000000000',
       format('d8000000-0000-0000-0000-00000000%s001', n)::uuid,
       'authenticated', 'authenticated', email,
       crypt('Seed123!', gen_salt('bf')), now(), now(), now(),
       '{"provider":"email","providers":["email"]}', '{}', '', '', '', ''
  FROM seed_parents
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.identities (
  provider_id, user_id, identity_data, provider,
  last_sign_in_at, created_at, updated_at, id
)
SELECT email, format('d8000000-0000-0000-0000-00000000%s001', n)::uuid,
       jsonb_build_object(
         'sub', format('d8000000-0000-0000-0000-00000000%s001', n), 'email', email),
       'email', now(), now(), now(),
       format('d8000000-0000-0000-0000-00000000%s002', n)::uuid
  FROM seed_parents
ON CONFLICT (provider, provider_id) DO NOTHING;

-- A phone, a name, a timezone and a place are filled in, so onboarding asks
-- only for a child. Only the parents with a child have finished it.
INSERT INTO public.accounts (
  id, org_id, auth_user_id, email, phone_e164, email_verified, email_verified_at,
  preferred_contact_channels, status, primary_role, role_status, onboarding_completed_at,
  created_by, updated_by
)
SELECT format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s001', n)::uuid, email,
       format('+1555010000%s', n), true, now(),
       '{email}', 'active', 'guardian', 'active', CASE WHEN has_child THEN now() END,
       'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
  FROM seed_parents
ON CONFLICT DO NOTHING;

INSERT INTO public.profiles (
  id, org_id, account_id, kind, display_name, first_name, last_name,
  avatar_source, avatar_seed, timezone, locale, status,
  country_code, country_name, region, ui_theme_key,
  created_by, updated_by
)
SELECT format('d8000000-0000-0000-0000-00000000%s020', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       'guardian', format('%s %s', first_name, left(last_name, 1)), first_name, last_name,
       'seed', format('d8000000-0000-0000-0000-00000000%s010', n), 'America/New_York',
       'en-US', 'active', 'US', 'United States', 'New York', 'teal',
       'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
  FROM seed_parents
ON CONFLICT DO NOTHING;

-- City and postal code are private to the person and their guardians.
INSERT INTO public.profile_private_details (profile_id, org_id, city, postal_code)
SELECT format('d8000000-0000-0000-0000-00000000%s020', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b', 'Brooklyn', '11201'
  FROM seed_parents
ON CONFLICT DO NOTHING;

UPDATE public.accounts a
   SET active_profile_id = format('d8000000-0000-0000-0000-00000000%s020', s.n)::uuid
  FROM seed_parents s
 WHERE a.id = format('d8000000-0000-0000-0000-00000000%s010', s.n)::uuid
   AND a.active_profile_id IS NULL;

INSERT INTO public.user_roles (id, org_id, account_id, role_key, assigned_by, created_by)
SELECT format('d8000000-0000-0000-0000-00000000%s030', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid, 'guardian',
       'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
  FROM seed_parents
ON CONFLICT DO NOTHING;

INSERT INTO public.user_onboarding_status (id, org_id, profile_id, last_completed_step, completed)
SELECT format('d8000000-0000-0000-0000-00000000%s040', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s020', n)::uuid, 'family', true
  FROM seed_parents WHERE has_child
ON CONFLICT DO NOTHING;

-- Their children: an account without a sign-in, as when a parent adds one.
INSERT INTO public.accounts (
  id, org_id, preferred_contact_channels, status, primary_role, role_status,
  onboarding_completed_at, created_by, updated_by
)
SELECT format('d8000000-0000-0000-0000-00000000%s110', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b', '{email}', 'active', 'child', 'active', now(),
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid
  FROM seed_parents WHERE has_child
ON CONFLICT DO NOTHING;

INSERT INTO public.profiles (
  id, org_id, account_id, kind, display_name, first_name, last_name,
  avatar_source, avatar_seed, timezone, locale, status, ui_theme_key, created_by, updated_by
)
SELECT format('d8000000-0000-0000-0000-00000000%s120', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s110', n)::uuid,
       'child', format('%s %s', child_name, left(last_name, 1)), child_name, last_name,
       'seed', format('d8000000-0000-0000-0000-00000000%s110', n), 'America/New_York',
       'en-US', 'active', 'indigo',
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid
  FROM seed_parents WHERE has_child
ON CONFLICT DO NOTHING;

UPDATE public.accounts a
   SET active_profile_id = format('d8000000-0000-0000-0000-00000000%s120', s.n)::uuid
  FROM seed_parents s
 WHERE s.has_child
   AND a.id = format('d8000000-0000-0000-0000-00000000%s110', s.n)::uuid
   AND a.active_profile_id IS NULL;

INSERT INTO public.child_profiles (profile_id, org_id, birth_year, created_by, updated_by)
SELECT format('d8000000-0000-0000-0000-00000000%s120', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b', '2016',
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid
  FROM seed_parents WHERE has_child
ON CONFLICT DO NOTHING;

INSERT INTO public.child_profile_grade_level (
  id, org_id, profile_id, grade_id, grade_label, created_by, updated_by
)
SELECT format('d8000000-0000-0000-0000-00000000%s121', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s120', n)::uuid, 'grade_4', 'grade_4',
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid
  FROM seed_parents WHERE has_child
ON CONFLICT DO NOTHING;

-- The family is made with the first child, named as the app names it.
INSERT INTO public.families (id, org_id, display_name, created_by)
SELECT format('d8000000-0000-0000-0000-00000000%s200', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b', format('%s''s Family', last_name),
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid
  FROM seed_parents WHERE has_child
ON CONFLICT DO NOTHING;

INSERT INTO public.family_links (
  id, org_id, family_id, guardian_account_id, child_account_id, relation, created_by, updated_by
)
SELECT format('d8000000-0000-0000-0000-00000000%s210', n)::uuid,
       '6d121c93-6deb-4130-8fb0-fb449999d21b',
       format('d8000000-0000-0000-0000-00000000%s200', n)::uuid,
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       format('d8000000-0000-0000-0000-00000000%s110', n)::uuid, 'guardian',
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid,
       format('d8000000-0000-0000-0000-00000000%s010', n)::uuid
  FROM seed_parents WHERE has_child
ON CONFLICT DO NOTHING;

-- What the API's setUpNewFamilyStaff() does, one family at a time and in order,
-- so each lead is chosen knowing the ones before. Each step skips a family it
-- has already handled, so running the seed again changes nothing.
DO $$
DECLARE
  v_n int;
  v_family uuid;
BEGIN
  FOR v_n IN SELECT n FROM pg_temp.seed_parents WHERE has_child ORDER BY n LOOP
    v_family := format('d8000000-0000-0000-0000-00000000%s200', v_n)::uuid;
    PERFORM public.assign_default_family_lead('6d121c93-6deb-4130-8fb0-fb449999d21b', v_family);
    PERFORM public.assign_default_family_team('6d121c93-6deb-4130-8fb0-fb449999d21b', v_family);
    PERFORM public.assign_family_lead_from_team('6d121c93-6deb-4130-8fb0-fb449999d21b', v_family);
  END LOOP;
END;
$$;

DROP TABLE IF EXISTS pg_temp.seed_parents;
DROP TABLE IF EXISTS pg_temp.seed_staff;
SELECT pg_catalog.set_config('search_path', '', false);
