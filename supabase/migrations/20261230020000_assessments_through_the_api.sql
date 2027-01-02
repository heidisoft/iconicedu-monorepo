-- ADR-037 step 4: assessments follow team permissions, which the API checks per delivery
-- and per learner. Close the database's own reads and writes first, as step 2b did for
-- classrooms: every signed-in member could read every test and question (answer keys
-- included) and every delivery (with its public link token), any staff member could read
-- every learner's skill mastery, and any staff, admin or owner could write tests,
-- questions and the curriculum directly, without Write assessments.
--
-- Neither app reads or writes these tables directly (pnpm guard:frontend-table-access);
-- apps/api uses the service role for all of them. Learners keep the policies that show
-- them their own sessions, answers and results.

-- Reads by organization, and staff's read of everyone's mastery.
drop policy if exists deliveries_read_org on public.assessment_deliveries;
drop policy if exists items_read on public.assessment_items;
drop policy if exists tests_read on public.assessment_tests;
drop policy if exists curriculum_read on public.assessment_subjects;
drop policy if exists domains_read on public.assessment_domains;
drop policy if exists skills_read on public.assessment_skills;
drop policy if exists skill_mastery_staff on public.assessment_skill_mastery;

-- Writes by role, which skipped the permission.
drop policy if exists items_write on public.assessment_items;
drop policy if exists tests_write on public.assessment_tests;
drop policy if exists curriculum_write on public.assessment_subjects;
drop policy if exists domains_write on public.assessment_domains;
drop policy if exists skills_write on public.assessment_skills;

-- The test library and deliveries: only through the API.
revoke all on table
  public.assessment_subjects,
  public.assessment_domains,
  public.assessment_skills,
  public.assessment_skill_prerequisites,
  public.assessment_items,
  public.assessment_tests,
  public.assessment_test_sections,
  public.assessment_test_section_items,
  public.assessment_test_skill_pools,
  public.assessment_deliveries,
  public.assessment_delivery_participants
  from anon, authenticated;

-- A learner's own rows stay readable to them; answering and scoring go through the API.
revoke insert, update, delete, truncate on table
  public.assessment_sessions,
  public.assessment_responses,
  public.assessment_results,
  public.assessment_skill_scores,
  public.assessment_skill_mastery
  from anon, authenticated;
