-- A family can answer a tutor's move: once the tutor moves a lesson, the family
-- may pick another time one time, or cancel it free until it starts.
--
-- moved_by says who made a move. Rows recorded before this column keep null and
-- are treated as the lesson's one ordinary move, as they were.
alter table public.tutoring_lesson_changes
  add column moved_by text,
  add constraint tutoring_lesson_changes_moved_by check (
    moved_by is null or (kind = 'makeup' and moved_by in ('family', 'tutor', 'staff'))
  );

comment on column public.tutoring_lesson_changes.moved_by is
  'Who moved the lesson: family, tutor or staff. Null on cancellations and on moves recorded before 2026-12-15.';

-- Was one make-up per lesson. Now one by the tutor and one by anyone else, so a
-- second concurrent request of either kind still fails. The lesson keeps its
-- occurrence key through both moves and is still charged at most once.
drop index public.tutoring_lesson_changes_one_makeup_idx;
create unique index tutoring_lesson_changes_one_makeup_idx
  on public.tutoring_lesson_changes
    (org_id, enrollment_id, occurrence_key, (coalesce(moved_by = 'tutor', false)))
  where kind = 'makeup';
