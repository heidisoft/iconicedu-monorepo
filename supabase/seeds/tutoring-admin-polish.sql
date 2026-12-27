-- ---------------------------------------------------------------------------
-- ADMIN POLISH SEED DATA (local testing, ADR-040)
-- ---------------------------------------------------------------------------
-- Loaded after staff-teams.sql on every `supabase db reset` (see [db.seed] in
-- supabase/config.toml), for ICONIC Academy (/i). Safe to run again.
--
-- Password for every seed user: Seed123!
--
-- What it adds:
--   Patel's Family    An archived family with nobody in it. Admin -> Users ->
--                     Families -> Archived shows it, with Restore.
--   Barbara Y         Paid in GBP from this month. Settings -> Payments ->
--                     Currencies shows tutors paid per currency, and GBP (off
--                     for families) as a currency only tutors are paid in.
--   Reading at home   A community channel with a reviewed question from Lura H
--                     and an answer from Denise R, both waiting for a yes.
--                     Sign in as Lura H (iconicedudev+guardian1@gmail.com) and
--                     open Your community to agree or decline. Turn Community
--                     off under Settings -> Add-ons to see the note that
--                     replaces "Yes, publish it" (No stays).
--
-- Already in the other seeds:
--   Several children  Lura H (Hines, four) and Jessica K (Klein, two): booking
--                     starts on the first child with the student step open.
--   One child         Omar R, Ruth E, Sara K: booking starts on that child.
--   Family contact    Lura H has lessons coming, so "Ask <lead>" sits in the
--                     mobile home header; Omar R has none, so the card shows.
--
-- ICONIC Academy's currency is locked (it has booking holds). To change an
-- academy currency, create a second workspace in the app: it starts with
-- billing set up, nothing booked and every add-on off.
-- ---------------------------------------------------------------------------

-- Archived family.
insert into public.families (id, org_id, display_name, created_by, updated_by, archived_at, archived_by)
values (
  'd9000000-0000-0000-0000-000000000100',
  '6d121c93-6deb-4130-8fb0-fb449999d21b',
  'Patel''s Family',
  'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c',
  'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c',
  now() - interval '3 days',
  'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
)
on conflict (id) do nothing;

-- Barbara Y is paid in GBP from the first of this month.
insert into public.tutor_pay_currencies
  (id, org_id, tutor_profile_id, currency, effective_month, reason, created_by_account_id)
values (
  'd9000000-0000-0000-0000-000000000200',
  '6d121c93-6deb-4130-8fb0-fb449999d21b',
  'f59bebaa-0e3b-4fd7-8f75-f23e1913d23b',
  'GBP',
  date_trunc('month', now())::date,
  'Seed: moved to the UK.',
  'ef1fe6ef-4bac-42ac-90a8-7aea69a0e41c'
)
on conflict do nothing;

-- A community channel Marc F runs, and a reviewed exchange waiting for its authors.
insert into public.channels
  (id, org_id, kind, topic, icon_key, visibility, purpose, status, posting_policy_kind,
   join_mode, audience_kinds, created_by_profile_id, created_by, updated_by)
values (
  'd9000000-0000-0000-0000-000000000300',
  '6d121c93-6deb-4130-8fb0-fb449999d21b',
  'channel',
  'Reading at home',
  'users',
  'public',
  'community',
  'active',
  'members-only',
  'open',
  array['guardian', 'educator', 'staff']::public.profile_kind[],
  'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88',
  'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88',
  'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88'
)
on conflict (id) do nothing;

insert into public.community_publications
  (id, org_id, channel_id, slug, title, created_by_profile_id, created_at)
values (
  'd9000000-0000-0000-0000-000000000310',
  '6d121c93-6deb-4130-8fb0-fb449999d21b',
  'd9000000-0000-0000-0000-000000000300',
  'getting-a-reluctant-reader-started',
  'Getting a reluctant reader started',
  'bc6c30e6-0166-45cf-8f97-e7cfb08f4d88',
  now() - interval '1 day'
)
on conflict (id) do nothing;

insert into public.community_publication_items
  (id, publication_id, position, author_profile_id, author_name, author_kind, body)
values
  (
    'd9000000-0000-0000-0000-000000000311',
    'd9000000-0000-0000-0000-000000000310',
    0,
    '31e0ac04-7de8-470b-8025-9f4c95913330',
    'Lura H',
    'guardian',
    'My youngest puts off reading every evening. How do other families get a reluctant reader started?'
  ),
  (
    'd9000000-0000-0000-0000-000000000312',
    'd9000000-0000-0000-0000-000000000310',
    1,
    '20153b53-c8b9-4558-8472-146bedb9f76b',
    'Denise R',
    'educator',
    'Let them choose the book, even a comic, and read the first page together. Ten minutes a day beats an hour once a week.'
  )
on conflict (id) do nothing;
