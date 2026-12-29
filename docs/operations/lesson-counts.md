# Lesson Counts

**Last Updated:** 2026-12-24

One count of a booked class's lessons, read the same way by tutors, families and staff
([ADR-032](../decisions/032-tutor-self-service-switched-on-by-scope.md) §4). Nothing new is stored:
the API counts from the calendar, lesson changes, extra lessons, completions, staff decisions and
cover-ups. Contract: `packages/shared-types/src/vm/lesson-tally.ts`. Rules:
`apps/api/src/lib/lesson-tally`. API: `GET booking/:orgId/lesson-tally?from=&to=`.

Phase 2 of the [plan](../../plan/feature-tutor-self-service-1.md) is built.

## Where People See It

| Who      | Web       | Mobile                 |
| -------- | --------- | ---------------------- |
| Tutors   | Not shown | Teaching → **Lessons** |
| Families | Not shown | Not shown              |

Billing stopped showing the counts in
[ADR-041](../decisions/041-lessons-change-in-the-classroom-and-a-plain-billing-page.md). The web Teaching pages no longer have a Lessons page; an old `?tab=lessons` link opens Availability.
A tutor's admin page no longer has a Lessons tab
([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §4).

It shows one month per classroom, with the previous and next month a tap away. Selecting a number
lists the lessons behind it.

## What Is Counted

| Group     | Counts                                                                                  |
| --------- | --------------------------------------------------------------------------------------- |
| Planned   | Weekly lessons; extra lessons booked by the family; extra lessons booked by the academy |
| Outcome   | Took place; learner absent; tutor absent; didn't happen; being reviewed; waiting        |
| Moved     | By the tutor; by the family or academy; moved late (used a free late change)            |
| Cancelled | By the family in time; late and charged; late and not charged; by the tutor             |
| Made up   | Make-up lessons after a free late cancellation; cover-up sessions                       |

**Which month a lesson counts in:**

- planned lessons and their outcome: the month the lesson now takes place;
- moves and cancellations: the month the lesson was first planned for;
- make-ups and cover-ups: the month they take place.

Dates are read in the booking's billing time zone. Lessons before the booking's billing start, or
taken off the booking, are not counted.

**Outcome** comes from a staff decision on the lesson when there is one; otherwise from the
completion prompts: confirmed by anyone is "took place", disputed is "being reviewed", and no answer
yet is "waiting".

**Not counted:** academy closures. A closure only stops new bookings and leaves no record on a
lesson.

## Who Can See What

- Without a filter, a person sees the bookings they teach and the bookings of families where they are
  a guardian with billing access. These are the same bookings their lesson menu shows.
- Staff filter by tutor (`tutorProfileId`, needs `reports.view` and `reports.tutors`) or by family
  (`familyId`, needs `reports.view` and `reports.people`).
- A period is at most a year.

The sessions and tutors reports keep their own counting: they cover every finished session, booked
or not, and date changes by when they were made. Their totals can differ from the lesson counts for
that reason.

## Checking It

- Rules: `pnpm --filter api exec jest src/lib/lesson-tally`.
- Against a local database:
  `LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres pnpm --filter api exec jest lesson-tally.db`.
