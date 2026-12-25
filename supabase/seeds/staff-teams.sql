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
--
-- New families join North pod (the team for new families), and with no lead for new
-- families, whichever of Harold B and Grace L leads fewer families becomes their lead.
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

DROP TABLE IF EXISTS pg_temp.seed_staff;
SELECT pg_catalog.set_config('search_path', '', false);
