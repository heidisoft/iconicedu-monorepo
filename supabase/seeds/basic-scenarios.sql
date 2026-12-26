-- ---------------------------------------------------------------------------
-- BASIC SCENARIOS SEED DATA (local testing)
-- ---------------------------------------------------------------------------
-- Loaded after supabase/seed.sql on every `supabase db reset` (see
-- [db.seed] in supabase/config.toml). It builds on the accounts, classrooms
-- and booking settings that seed.sql creates for ICONIC Academy (/i).
--
-- Password for every seed user: Seed123!
--
-- Scenarios:
--   1. A student who signs in: Noah H (iconicedudev+student1@gmail.com), a
--      Grade 5 child in Lura H's (guardian1) family, with onboarding done.
--   2. A booked weekly classroom: "English with Ms Barbara", Noah with
--      Barbara Y (educator2), pay after lessons. Lessons started three weeks
--      ago on Tuesdays at 4pm Los Angeles time; last week's lesson was
--      cancelled for a holiday and next week's is moved to Wednesday.
--   3. A classroom conversation: a pinned welcome, a question with a threaded
--      reply, a reaction, a saved message and one unread message for Noah.
--   4. A direct message between Lura H (guardian1) and Denise R (educator1).
--   5. An open support request from Jessica K (guardian2), assigned to
--      Harold B (staff1).
--   6. A pending child invitation sent by Jessica K that expires in 7 days.
--   7. A completed assessment: Noah's attempt at the Grade 4 check-in.
--   8. Card fees and family currencies (ADR-035): a 2.9% + $0.30 card fee,
--      AUD and LKR enabled for families (GBP switched off), Jessica K's
--      family billed in AUD, rules set in AUD and LKR, and this month's AUD
--      rate locked.
--
-- Times are relative to the moment of the reset, so "upcoming" lessons and the
-- invitation stay current however long ago the database was reset.
-- Fixed ids start with d1..d7 so they never collide with seed.sql.
-- ---------------------------------------------------------------------------

-- Expose pgcrypto (crypt / gen_salt) for the auth user's password hash.
SELECT pg_catalog.set_config('search_path', 'extensions, public', false);

-- Anchors for every relative time below.
--   series_start: the first lesson, a Tuesday 16:00 in Los Angeles three weeks ago.
DROP TABLE IF EXISTS pg_temp.seed_clock;
CREATE TEMPORARY TABLE seed_clock AS
SELECT
  (((date_trunc('week', now() AT TIME ZONE 'America/Los_Angeles') - interval '3 weeks'
      + interval '1 day 16 hours') AT TIME ZONE 'America/Los_Angeles')) AS series_start;

-- ===========================================================================
-- 1. Student who signs in: Noah H
-- ===========================================================================

INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, email_change, email_change_token_new, recovery_token
) VALUES
  ('00000000-0000-0000-0000-000000000000',
   'd1000000-0000-0000-0000-000000000001',
   'authenticated', 'authenticated', 'iconicedudev+student1@gmail.com',
   crypt('Seed123!', gen_salt('bf')), now(), now(), now(),
   '{"provider":"email","providers":["email"]}', '{}', '', '', '', '')
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.identities (
  provider_id, user_id, identity_data, provider,
  last_sign_in_at, created_at, updated_at, id
) VALUES
  ('iconicedudev+student1@gmail.com', 'd1000000-0000-0000-0000-000000000001',
   '{"sub":"d1000000-0000-0000-0000-000000000001","email":"iconicedudev+student1@gmail.com"}'::jsonb,
   'email', now(), now(), now(), 'd1000000-0000-0000-0000-000000000002')
ON CONFLICT (provider, provider_id) DO NOTHING;

-- Account: primary role child, active, onboarding complete, so sign-in lands
-- on the dashboard instead of role selection.
INSERT INTO public.accounts (
  id, org_id, auth_user_id, email, email_verified, email_verified_at,
  preferred_contact_channels, status, primary_role, role_status, onboarding_completed_at,
  created_by, updated_by
) VALUES
  ('d1000000-0000-0000-0000-000000000010', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd1000000-0000-0000-0000-000000000001', 'iconicedudev+student1@gmail.com', true, now(),
   '{email}', 'active', 'child', 'active', now(),
   '66bd5628-af1e-4bf4-9263-e0f097d388bd', '66bd5628-af1e-4bf4-9263-e0f097d388bd')
ON CONFLICT DO NOTHING;

INSERT INTO public.profiles (
  id, org_id, account_id, kind, display_name, first_name, last_name,
  avatar_source, avatar_seed, timezone, locale, status,
  country_code, country_name, region, ui_theme_key,
  created_by, updated_by
) VALUES
  ('d1000000-0000-0000-0000-000000000020', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd1000000-0000-0000-0000-000000000010', 'child', 'Noah H', 'Noah', 'Hines',
   'seed', 'd1000000-0000-0000-0000-000000000010', 'America/New_York', 'en-US', 'active',
   'US', 'United States', 'New York', 'indigo',
   '66bd5628-af1e-4bf4-9263-e0f097d388bd', '66bd5628-af1e-4bf4-9263-e0f097d388bd')
ON CONFLICT DO NOTHING;

-- City and postal code are private to the person and their guardians.
INSERT INTO public.profile_private_details (profile_id, org_id, city, postal_code) VALUES
  ('d1000000-0000-0000-0000-000000000020', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'New York', '10314')
ON CONFLICT DO NOTHING;

UPDATE public.accounts
   SET active_profile_id = 'd1000000-0000-0000-0000-000000000020'
 WHERE id = 'd1000000-0000-0000-0000-000000000010' AND active_profile_id IS NULL;

INSERT INTO public.child_profiles (
  profile_id, org_id, birth_year, school_name, interests, strengths,
  learning_preferences, motivation_styles, communication_styles, created_by, updated_by
) VALUES
  ('d1000000-0000-0000-0000-000000000020', '6d121c93-6deb-4130-8fb0-fb449999d21b', '2015',
   'PS 8 Staten Island', '{reading,soccer}', '{curious}', '{}', '{}', '{}',
   '66bd5628-af1e-4bf4-9263-e0f097d388bd', '66bd5628-af1e-4bf4-9263-e0f097d388bd')
ON CONFLICT DO NOTHING;

INSERT INTO public.child_profile_grade_level (id, org_id, profile_id, grade_id, grade_label, created_by, updated_by) VALUES
  ('d1000000-0000-0000-0000-000000000021', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd1000000-0000-0000-0000-000000000020', 'grade_5', 'grade_5',
   '66bd5628-af1e-4bf4-9263-e0f097d388bd', '66bd5628-af1e-4bf4-9263-e0f097d388bd')
ON CONFLICT DO NOTHING;

-- Lura H (guardian1) manages Noah in the Hines family.
INSERT INTO public.family_links (
  id, org_id, family_id, guardian_account_id, child_account_id, relation, created_by, updated_by
) VALUES
  ('d1000000-0000-0000-0000-000000000030', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   '82d8a661-9845-420b-aeaf-775ebd2dc33e', '66bd5628-af1e-4bf4-9263-e0f097d388bd',
   'd1000000-0000-0000-0000-000000000010', 'guardian',
   '66bd5628-af1e-4bf4-9263-e0f097d388bd', '66bd5628-af1e-4bf4-9263-e0f097d388bd')
ON CONFLICT DO NOTHING;

INSERT INTO public.user_onboarding_status (id, org_id, profile_id, last_completed_step, completed) VALUES
  ('d1000000-0000-0000-0000-000000000040', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd1000000-0000-0000-0000-000000000020', 'child-profile', true)
ON CONFLICT DO NOTHING;

-- ===========================================================================
-- 2. Booked weekly classroom: English with Ms Barbara (pay after lessons)
-- ===========================================================================

-- The confirmed booking hold the enrollment came from.
INSERT INTO public.booking_holds (
  id, org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
  subject_id, offering_id, payment_option, weekday, tutor_local_time, tutor_timezone,
  currency, quote_version, quote, status, resolved_at, expires_at,
  created_by_kind, created_by_account_id, created_at
)
SELECT
  'd2000000-0000-0000-0000-000000000001', '6d121c93-6deb-4130-8fb0-fb449999d21b',
  'seed-basic-scenarios-noah-english', '82d8a661-9845-420b-aeaf-775ebd2dc33e',
  'd1000000-0000-0000-0000-000000000020', 'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b',
  '3d320137-d9a4-4242-b007-250508d6253c', 'b3000000-0000-0000-0000-000000000002',
  'pay_after', 'TU', '16:00', 'America/Los_Angeles', 'USD', repeat('0', 64),
  jsonb_build_object(
    'lessons', jsonb_build_array(jsonb_build_object(
      'startAt', to_char(series_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'endAt', to_char((series_start + interval '1 hour') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'billingDate', to_char(series_start AT TIME ZONE 'America/New_York', 'YYYY-MM-DD'),
      'priceMinor', 5400)),
    'skippedForClosure', '[]'::jsonb),
  'confirmed', series_start - interval '5 days', series_start - interval '5 days' + interval '20 minutes',
  'guardian', '66bd5628-af1e-4bf4-9263-e0f097d388bd', series_start - interval '5 days'
FROM seed_clock
ON CONFLICT DO NOTHING;

INSERT INTO public.learning_spaces (
  id, org_id, kind, status, title, icon_key, subject, description, created_by, updated_by
) VALUES
  ('d2000000-0000-0000-0000-000000000010', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'one_on_one', 'active', 'English with Ms Barbara', 'book-open', 'English Language Arts',
   'Weekly English Language Arts with Ms Barbara',
   'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88')
ON CONFLICT DO NOTHING;

INSERT INTO public.tutoring_enrollments (
  id, org_id, hold_id, billing_family_id, learner_profile_id, tutor_profile_id,
  subject_id, offering_id, payment_option, billing_start_date, policy_snapshot, quote,
  paying_guardian_account_id, accepted_terms_version, confirmed_by_kind, confirmed_by_account_id,
  confirmation_method, provisioning_status, classroom_id, provisioned_at, created_at
)
SELECT
  'd2000000-0000-0000-0000-000000000002', h.org_id, h.id, h.billing_family_id, h.learner_profile_id,
  h.tutor_profile_id, h.subject_id, h.offering_id, 'pay_after',
  (c.series_start AT TIME ZONE 'America/New_York')::date,
  jsonb_build_object(
    'offeringId', o.id, 'durationMinutes', o.duration_minutes, 'baseMinutes', o.base_minutes,
    'billingSettingsId', s.id, 'billingTimezone', s.billing_timezone,
    'completionCutoffDays', s.completion_cutoff_days, 'dueWindowDays', s.due_window_days,
    'gracePeriodDays', s.grace_period_days, 'shortLessonPolicy', s.short_lesson_policy,
    'coverUpDeadlineDays', s.cover_up_deadline_days, 'newClassNoticeDays', s.new_class_notice_days,
    'meetingProvider', 'zoom', 'meetingMode', 'video'),
  h.quote, '66bd5628-af1e-4bf4-9263-e0f097d388bd', 'seed', 'guardian',
  '66bd5628-af1e-4bf4-9263-e0f097d388bd', 'self_service', 'provisioned',
  'd2000000-0000-0000-0000-000000000010', h.resolved_at, h.resolved_at
FROM public.booking_holds h
CROSS JOIN seed_clock c
JOIN public.tutoring_class_offerings o ON o.id = h.offering_id
JOIN public.org_billing_settings s ON s.id = 'b2000000-0000-0000-0000-000000000001'
WHERE h.id = 'd2000000-0000-0000-0000-000000000001'
ON CONFLICT DO NOTHING;

INSERT INTO public.channels (
  id, org_id, kind, topic, icon_key, description, visibility, purpose, status,
  posting_policy_kind, allow_threads, allow_reactions, primary_entity_kind, primary_entity_id,
  created_by_profile_id, created_by, updated_by, ui_theme_key, live_session_config
) VALUES
  ('d2000000-0000-0000-0000-000000000020', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'channel', 'English with Ms Barbara', 'book-open', 'Weekly English Language Arts with Ms Barbara',
   'private', 'learning-space', 'active', 'members-only', true, true,
   'learning_space', 'd2000000-0000-0000-0000-000000000010',
   'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88',
   'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'teal',
   '{"mode": "video", "enabled": true, "provider": "zoom"}')
ON CONFLICT DO NOTHING;

INSERT INTO public.channel_capabilities (id, org_id, channel_id, capability, created_by, updated_by) VALUES
  ('d2000000-0000-0000-0000-000000000021', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000020', 'has_schedule',  'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'),
  ('d2000000-0000-0000-0000-000000000022', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000020', 'has_homework',  'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'),
  ('d2000000-0000-0000-0000-000000000023', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000020', 'has_summaries', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88')
ON CONFLICT DO NOTHING;

INSERT INTO public.learning_space_channels (id, org_id, learning_space_id, channel_id, is_primary, created_by, updated_by) VALUES
  ('d2000000-0000-0000-0000-000000000024', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd2000000-0000-0000-0000-000000000010', 'd2000000-0000-0000-0000-000000000020', true,
   'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88')
ON CONFLICT DO NOTHING;

-- Barbara (tutor), Noah (student) and Lura (guardian).
INSERT INTO public.learning_space_participants (id, org_id, learning_space_id, profile_id, created_by, updated_by) VALUES
  ('d2000000-0000-0000-0000-000000000030', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000010', 'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'),
  ('d2000000-0000-0000-0000-000000000031', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000010', 'd1000000-0000-0000-0000-000000000020', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'),
  ('d2000000-0000-0000-0000-000000000032', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000010', '31e0ac04-7de8-470b-8025-9f4c95913330', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88')
ON CONFLICT DO NOTHING;

INSERT INTO public.channel_members (id, org_id, channel_id, profile_id, created_by, updated_by) VALUES
  ('d2000000-0000-0000-0000-000000000040', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000020', 'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'),
  ('d2000000-0000-0000-0000-000000000041', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000020', 'd1000000-0000-0000-0000-000000000020', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'),
  ('d2000000-0000-0000-0000-000000000042', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000020', '31e0ac04-7de8-470b-8025-9f4c95913330', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88')
ON CONFLICT DO NOTHING;

-- Weekly lesson series, Tuesdays 16:00-17:00 Los Angeles.
INSERT INTO public.class_schedules (
  id, org_id, title, description, start_at, end_at, timezone, status, visibility, theme_key,
  source_kind, source_learning_space_id, source_channel_id, created_by, updated_by
)
SELECT
  'd3000000-0000-0000-0000-000000000001', '6d121c93-6deb-4130-8fb0-fb449999d21b',
  'English with Ms Barbara', 'Weekly English Language Arts with Ms Barbara',
  series_start, series_start + interval '1 hour', 'America/Los_Angeles', 'scheduled',
  'class-members', 'teal', 'class_session',
  'd2000000-0000-0000-0000-000000000010', 'd2000000-0000-0000-0000-000000000020',
  'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'
FROM seed_clock
ON CONFLICT DO NOTHING;

INSERT INTO public.class_schedule_participants (
  id, org_id, schedule_id, profile_id, role, status, display_name, theme_key, created_by, updated_by
) VALUES
  ('d3000000-0000-0000-0000-000000000002', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd3000000-0000-0000-0000-000000000001',
   'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b', 'educator', 'accepted', 'Barbara Y', 'teal',
   'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'),
  ('d3000000-0000-0000-0000-000000000003', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd3000000-0000-0000-0000-000000000001',
   'd1000000-0000-0000-0000-000000000020', 'child', 'accepted', 'Noah H', 'indigo',
   'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88')
ON CONFLICT DO NOTHING;

INSERT INTO public.class_schedule_recurrence (
  id, org_id, schedule_id, frequency, interval, timezone, raw_rrule, byminute, byhour, byday, wkst,
  created_by, updated_by
) VALUES
  ('d3000000-0000-0000-0000-000000000004', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd3000000-0000-0000-0000-000000000001',
   'weekly', 1, 'America/Los_Angeles', 'FREQ=WEEKLY;BYMINUTE=0;BYHOUR=16;BYDAY=TU;WKST=MO',
   '{0}', '{16}', '{TU}', 'MO',
   'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88')
ON CONFLICT DO NOTHING;

-- Last week's lesson (week 3 of the series) is cancelled for a holiday.
INSERT INTO public.class_schedule_recurrence_exceptions (id, org_id, recurrence_id, occurrence_key, reason, created_by, updated_by)
SELECT
  'd3000000-0000-0000-0000-000000000005', '6d121c93-6deb-4130-8fb0-fb449999d21b',
  'd3000000-0000-0000-0000-000000000004',
  (series_start AT TIME ZONE 'America/Los_Angeles' + interval '2 weeks') AT TIME ZONE 'America/Los_Angeles',
  'Holiday', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'
FROM seed_clock
ON CONFLICT DO NOTHING;

-- Next week's lesson moves from Tuesday to Wednesday, same time.
INSERT INTO public.class_schedule_recurrence_overrides (id, org_id, recurrence_id, occurrence_key, patch, created_by, updated_by)
SELECT
  'd3000000-0000-0000-0000-000000000006', '6d121c93-6deb-4130-8fb0-fb449999d21b',
  'd3000000-0000-0000-0000-000000000004',
  lesson,
  jsonb_build_object(
    'startAt', to_char(moved AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'endAt', to_char((moved + interval '1 hour') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'reason', 'Tutor away on Tuesday'),
  'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88', 'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'
FROM (
  SELECT ((series_start AT TIME ZONE 'America/Los_Angeles' + interval '4 weeks') AT TIME ZONE 'America/Los_Angeles') AS lesson,
         ((series_start AT TIME ZONE 'America/Los_Angeles' + interval '4 weeks 1 day') AT TIME ZONE 'America/Los_Angeles') AS moved
  FROM seed_clock
) t
ON CONFLICT DO NOTHING;

-- ===========================================================================
-- 3. Classroom conversation
-- ===========================================================================

INSERT INTO public.messages (id, org_id, channel_id, sender_profile_id, type, created_at, created_by, updated_by)
SELECT id::uuid, '6d121c93-6deb-4130-8fb0-fb449999d21b', 'd2000000-0000-0000-0000-000000000020',
       sender::uuid, 'text', series_start + offset_interval, account::uuid, account::uuid
FROM seed_clock, (VALUES
  -- Barbara's welcome, pinned below.
  ('d4000000-0000-0000-0000-000000000001', 'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b', 'c107a6b5-730c-4b71-87a8-2d629268d5de', interval '-2 days'),
  -- Noah's question; Barbara answers in a thread.
  ('d4000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000020', 'd1000000-0000-0000-0000-000000000010', interval '1 week 2 hours'),
  -- Barbara's homework note: the one message Noah has not read.
  ('d4000000-0000-0000-0000-000000000004', 'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b', 'c107a6b5-730c-4b71-87a8-2d629268d5de', interval '3 weeks 2 hours')
) AS m(id, sender, account, offset_interval)
ON CONFLICT DO NOTHING;

-- The threaded reply.
INSERT INTO public.messages (
  id, org_id, channel_id, sender_profile_id, type, created_at, thread_parent_id, created_by, updated_by
)
SELECT 'd4000000-0000-0000-0000-000000000003', '6d121c93-6deb-4130-8fb0-fb449999d21b',
       'd2000000-0000-0000-0000-000000000020', 'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b', 'text',
       series_start + interval '1 week 3 hours', 'd4000000-0000-0000-0000-000000000002',
       'c107a6b5-730c-4b71-87a8-2d629268d5de', 'c107a6b5-730c-4b71-87a8-2d629268d5de'
FROM seed_clock
ON CONFLICT DO NOTHING;

INSERT INTO public.message_text (message_id, org_id, payload, created_by, updated_by) VALUES
  ('d4000000-0000-0000-0000-000000000001', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   '{"text": "Welcome to English, Noah! Bring your reading journal to every lesson."}',
   'c107a6b5-730c-4b71-87a8-2d629268d5de', 'c107a6b5-730c-4b71-87a8-2d629268d5de'),
  ('d4000000-0000-0000-0000-000000000002', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   '{"text": "Do I need to finish chapter 3 before Tuesday?"}',
   'd1000000-0000-0000-0000-000000000010', 'd1000000-0000-0000-0000-000000000010'),
  ('d4000000-0000-0000-0000-000000000003', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   '{"text": "Just the first half. We will read the rest together."}',
   'c107a6b5-730c-4b71-87a8-2d629268d5de', 'c107a6b5-730c-4b71-87a8-2d629268d5de'),
  ('d4000000-0000-0000-0000-000000000004', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   '{"text": "Homework: write five sentences using this week''s vocabulary words."}',
   'c107a6b5-730c-4b71-87a8-2d629268d5de', 'c107a6b5-730c-4b71-87a8-2d629268d5de')
ON CONFLICT DO NOTHING;

INSERT INTO public.threads (
  id, org_id, channel_id, parent_message_id, snippet, author_id, author_name, message_count, last_reply_at,
  created_by, updated_by
)
SELECT 'd4000000-0000-0000-0000-000000000010', '6d121c93-6deb-4130-8fb0-fb449999d21b',
       'd2000000-0000-0000-0000-000000000020', 'd4000000-0000-0000-0000-000000000002',
       'Do I need to finish chapter 3 before Tuesday?', 'd1000000-0000-0000-0000-000000000020', 'Noah H',
       1, series_start + interval '1 week 3 hours',
       'd1000000-0000-0000-0000-000000000010', 'd1000000-0000-0000-0000-000000000010'
FROM seed_clock
ON CONFLICT DO NOTHING;

UPDATE public.messages SET thread_id = 'd4000000-0000-0000-0000-000000000010'
 WHERE id IN ('d4000000-0000-0000-0000-000000000002', 'd4000000-0000-0000-0000-000000000003')
   AND thread_id IS NULL;

INSERT INTO public.message_pins (id, org_id, channel_id, message_id, pinned_by, created_by, updated_by) VALUES
  ('d4000000-0000-0000-0000-000000000020', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd2000000-0000-0000-0000-000000000020', 'd4000000-0000-0000-0000-000000000001',
   'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b',
   'c107a6b5-730c-4b71-87a8-2d629268d5de', 'c107a6b5-730c-4b71-87a8-2d629268d5de')
ON CONFLICT DO NOTHING;

-- Lura reacts to the welcome; Noah saves the homework note.
INSERT INTO public.message_reactions (id, org_id, message_id, account_id, emoji, created_by, updated_by) VALUES
  ('d4000000-0000-0000-0000-000000000021', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd4000000-0000-0000-0000-000000000001', '66bd5628-af1e-4bf4-9263-e0f097d388bd', '👍',
   '66bd5628-af1e-4bf4-9263-e0f097d388bd', '66bd5628-af1e-4bf4-9263-e0f097d388bd')
ON CONFLICT DO NOTHING;

-- The API keeps this count in step with message_reactions; the seed writes it directly.
INSERT INTO public.message_reaction_counts (id, org_id, message_id, emoji, count) VALUES
  ('d4000000-0000-0000-0000-000000000023', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd4000000-0000-0000-0000-000000000001', '👍', 1)
ON CONFLICT DO NOTHING;

INSERT INTO public.message_saves (id, org_id, message_id, channel_id, profile_id, created_by, updated_by) VALUES
  ('d4000000-0000-0000-0000-000000000022', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   'd4000000-0000-0000-0000-000000000004', 'd2000000-0000-0000-0000-000000000020',
   'd1000000-0000-0000-0000-000000000020',
   'd1000000-0000-0000-0000-000000000010', 'd1000000-0000-0000-0000-000000000010')
ON CONFLICT DO NOTHING;

-- Posting a message creates and bumps each member's read state, so set Noah's
-- afterwards: read up to the threaded reply, leaving the homework note unread.
UPDATE public.channel_read_state r
   SET last_read_message_id = 'd4000000-0000-0000-0000-000000000003',
       last_read_at = c.series_start + interval '1 week 3 hours',
       unread_count = 1
  FROM seed_clock c
 WHERE r.channel_id = 'd2000000-0000-0000-0000-000000000020'
   AND r.account_id = 'd1000000-0000-0000-0000-000000000010'
   AND r.thread_id IS NULL;

-- ===========================================================================
-- 4. Direct message: Lura H (guardian1) and Denise R (educator1)
-- ===========================================================================

INSERT INTO public.messages (id, org_id, channel_id, sender_profile_id, type, created_at, created_by, updated_by)
VALUES
  ('d4000000-0000-0000-0000-000000000040', '6d121c93-6deb-4130-8fb0-fb449999d21b', '98a08304-a975-4bc4-9df5-1bd7af10f186',
   '31e0ac04-7de8-470b-8025-9f4c95913330', 'text', now() - interval '2 days',
   '66bd5628-af1e-4bf4-9263-e0f097d388bd', '66bd5628-af1e-4bf4-9263-e0f097d388bd'),
  ('d4000000-0000-0000-0000-000000000041', '6d121c93-6deb-4130-8fb0-fb449999d21b', '98a08304-a975-4bc4-9df5-1bd7af10f186',
   '20153b53-c8b9-4558-8472-146bedb9f76b', 'text', now() - interval '1 day',
   'bc1fbf5e-cdd7-4244-adda-2cbd666433be', 'bc1fbf5e-cdd7-4244-adda-2cbd666433be')
ON CONFLICT DO NOTHING;

INSERT INTO public.message_text (message_id, org_id, payload, created_by, updated_by) VALUES
  ('d4000000-0000-0000-0000-000000000040', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   '{"text": "Hi Denise, could Scott get a little extra practice on essay structure?"}',
   '66bd5628-af1e-4bf4-9263-e0f097d388bd', '66bd5628-af1e-4bf4-9263-e0f097d388bd'),
  ('d4000000-0000-0000-0000-000000000041', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   '{"text": "Of course. I will add a short paragraph exercise to his next lesson."}',
   'bc1fbf5e-cdd7-4244-adda-2cbd666433be', 'bc1fbf5e-cdd7-4244-adda-2cbd666433be')
ON CONFLICT DO NOTHING;

-- ===========================================================================
-- 5. Open support request: Jessica K (guardian2), assigned to Harold B (staff1)
-- ===========================================================================

INSERT INTO public.messages (id, org_id, channel_id, sender_profile_id, type, created_at, created_by, updated_by)
VALUES
  ('d5000000-0000-0000-0000-000000000001', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'f362694e-73ae-4109-834d-443563183029',
   '07749528-7ac5-428e-8c07-82a3e3d25c80', 'text', now() - interval '3 hours',
   'efb4fd26-82fa-45b8-a27c-f717a1749c87', 'efb4fd26-82fa-45b8-a27c-f717a1749c87')
ON CONFLICT DO NOTHING;

INSERT INTO public.message_text (message_id, org_id, payload, created_by, updated_by) VALUES
  ('d5000000-0000-0000-0000-000000000001', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   '{"text": "James cannot hear the tutor in his live lesson. Can someone help?"}',
   'efb4fd26-82fa-45b8-a27c-f717a1749c87', 'efb4fd26-82fa-45b8-a27c-f717a1749c87')
ON CONFLICT DO NOTHING;

INSERT INTO public.support_requests (
  id, org_id, channel_id, root_message_id, requester_profile_id, status, category, priority,
  assignee_profile_id, last_requester_message_at, created_at, updated_at
) VALUES
  ('d5000000-0000-0000-0000-000000000010', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'f362694e-73ae-4109-834d-443563183029',
   'd5000000-0000-0000-0000-000000000001', '07749528-7ac5-428e-8c07-82a3e3d25c80', 'open', 'technical', 'high',
   'ca5949ee-ce1e-4290-9a7d-7e66d6cce106', now() - interval '3 hours', now() - interval '3 hours', now() - interval '3 hours')
ON CONFLICT DO NOTHING;

INSERT INTO public.support_request_messages (message_id, request_id, org_id) VALUES
  ('d5000000-0000-0000-0000-000000000001', 'd5000000-0000-0000-0000-000000000010', '6d121c93-6deb-4130-8fb0-fb449999d21b')
ON CONFLICT DO NOTHING;

-- ===========================================================================
-- 6. Pending child invitation from Jessica K (guardian2)
-- ===========================================================================

INSERT INTO public.family_link_invites (
  id, org_id, family_id, invited_role, invited_email, created_by_account_id, status, expires_at,
  created_by, updated_by
) VALUES
  ('d6000000-0000-0000-0000-000000000001', '6d121c93-6deb-4130-8fb0-fb449999d21b', '0365ccc2-e2d8-49c1-a20a-ef1308c81681',
   'child', 'iconicedudev+child2@gmail.com', 'efb4fd26-82fa-45b8-a27c-f717a1749c87', 'pending', now() + interval '7 days',
   'efb4fd26-82fa-45b8-a27c-f717a1749c87', 'efb4fd26-82fa-45b8-a27c-f717a1749c87')
ON CONFLICT DO NOTHING;

-- ===========================================================================
-- 7. Completed assessment: Noah's Grade 4 check-in
-- ===========================================================================

INSERT INTO public.assessment_sessions (
  id, delivery_id, profile_id, status, attempt_number, started_at, submitted_at, time_spent_seconds
) VALUES
  ('d7000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000020',
   'submitted', 1, now() - interval '4 days 30 minutes', now() - interval '4 days', 1620)
ON CONFLICT DO NOTHING;

INSERT INTO public.assessment_results (
  id, session_id, delivery_id, profile_id, total_score, max_score, percentage, passed,
  needs_manual_grading, completed_at
) VALUES
  ('d7000000-0000-0000-0000-000000000002', 'd7000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001',
   'd1000000-0000-0000-0000-000000000020', 7, 9, 77.78, true, false, now() - interval '4 days')
ON CONFLICT DO NOTHING;

-- ===========================================================================
-- 8. Card fees and family currencies (ADR-035)
-- ===========================================================================
-- Settings -> Payments -> Card fees: card payments in USD add 2.9% + $0.30,
-- with tax at the academy's rate. Bank transfers and credit never do.
INSERT INTO public.family_card_fee_settings (
  id, org_id, currency, enabled, rate_basis_points, fixed_minor, effective_from, created_by_account_id
) VALUES
  ('d8000000-0000-0000-0000-000000000001', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'USD', true, 290, 30,
   '2026-01-01', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

-- Settings -> Payments -> Currencies: families may pay in USD (the academy
-- currency), AUD (rounded up to the built-in A$0.50) or LKR (rounded up to
-- LKR 100, set by staff). GBP was enabled once and is switched off again.
INSERT INTO public.family_currency_settings (
  id, org_id, currency, enabled, rounding_step_minor, created_by_account_id, created_at
) VALUES
  ('d8000000-0000-0000-0000-000000000010', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'AUD', true, NULL,
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', '2026-01-01'),
  ('d8000000-0000-0000-0000-000000000011', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'LKR', true, 10000,
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', '2026-01-01'),
  ('d8000000-0000-0000-0000-000000000012', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'GBP', true, NULL,
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', '2026-01-01'),
  ('d8000000-0000-0000-0000-000000000013', '6d121c93-6deb-4130-8fb0-fb449999d21b', 'GBP', false, NULL,
   'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c', '2026-02-01')
ON CONFLICT DO NOTHING;

-- Jessica K (guardian2) chose AUD on Billing, so the Klein family is quoted,
-- billed and refunded in AUD. It has no classes yet, so nothing moved.
INSERT INTO public.family_billing_currencies (
  id, org_id, family_id, currency, changed_by_kind, created_by_account_id, created_at
) VALUES
  ('d8000000-0000-0000-0000-000000000020', '6d121c93-6deb-4130-8fb0-fb449999d21b',
   '0365ccc2-e2d8-49c1-a20a-ef1308c81681', 'AUD', 'guardian',
   'efb4fd26-82fa-45b8-a27c-f717a1749c87', now() - interval '10 days')
ON CONFLICT DO NOTHING;

-- Exchange rates for family currencies. The academy's manual rates are used
-- until a month is locked: A$1.54 and LKR 310 per US$. This month's AUD rate
-- is locked by staff at US$0.65 per A$, so its charges and the revenue
-- report's exchange gain or loss use it.
INSERT INTO public.org_fx_rates (org_id, base_currency, quote_currency, rate, updated_by_account_id) VALUES
  ('6d121c93-6deb-4130-8fb0-fb449999d21b', 'USD', 'AUD', 1.54, 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c')
ON CONFLICT DO NOTHING;

INSERT INTO public.tutor_pay_fx_rates (
  id, org_id, period_month, billing_currency, pay_currency, rate, source, rate_as_of, reason,
  created_by_account_id
)
SELECT
  'd8000000-0000-0000-0000-000000000030', '6d121c93-6deb-4130-8fb0-fb449999d21b',
  date_trunc('month', now() AT TIME ZONE 'America/New_York')::date, 'AUD', 'USD', 0.65, 'staff', now(),
  'Seed: this month''s AUD rate', 'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
ON CONFLICT DO NOTHING;

-- Rules set in a family currency win over the academy's USD rule, converted:
--   * every subject, for AUD families: tutor rate + A$8.00 a lesson
--     (instead of the $5 margin converted, A$7.69);
--   * Math, for LKR families: LKR 4,500 an hour whoever teaches;
--   * English with Barbara Y, for AUD families: A$85.00 an hour (her own
--     override, ahead of her 20% margin).
INSERT INTO public.tutoring_pricing_settings (
  id, org_id, subject_id, tutor_profile_id, kind, currency, effective_from, amount, margin_unit, created_at
) VALUES
  ('d8000000-0000-0000-0000-000000000040', '6d121c93-6deb-4130-8fb0-fb449999d21b', NULL, NULL,
   'organization_margin', 'AUD', '2026-01-01', 800, 'fixed', '2026-01-01'),
  ('d8000000-0000-0000-0000-000000000041', '6d121c93-6deb-4130-8fb0-fb449999d21b', '391c8024-5fd4-41ce-afd2-8b2cd90cf22e', NULL,
   'subject_family_price', 'LKR', '2026-01-01', 450000, NULL, '2026-01-01'),
  ('d8000000-0000-0000-0000-000000000042', '6d121c93-6deb-4130-8fb0-fb449999d21b', '3d320137-d9a4-4242-b007-250508d6253c',
   'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b', 'tutor_subject_family_price', 'AUD', '2026-01-01', 8500, NULL, '2026-01-01')
ON CONFLICT DO NOTHING;

DROP TABLE pg_temp.seed_clock;

-- Restore empty search_path.
SELECT pg_catalog.set_config('search_path', '', false);
