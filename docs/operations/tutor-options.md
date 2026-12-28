# Tutor Options

**Last Updated:** 2026-12-24

What tutors may do themselves, chosen by the academy for everyone, a subject, a tutor or one tutor in
one subject ([ADR-032](../decisions/032-tutor-self-service-switched-on-by-scope.md)). Migration:
`20261227110000_tutor_option_rules.sql`. API: `apps/api/src/modules/tutor-options`. Resolver:
`apps/api/src/lib/tutor-options`.

Phases 1, 3, 4 and 5 of the [plan](../../plan/feature-tutor-self-service-1.md) are built. They cover
five options:

| Option                | Standard setting | What it allows                                                                                                      |
| --------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| Move lessons          | On               | A tutor moves one lesson to another of their free times.                                                            |
| Cancel lessons        | On               | A tutor cancels one lesson.                                                                                         |
| Invite families       | Off              | A tutor shares their own link ([Tutor Invitation Links](tutor-invitation-links.md)). Not by subject.                |
| Propose extra lessons | Off              | A tutor offers one-off lessons a family accepts and pays for ([Extra Lesson Proposals](extra-lesson-proposals.md)). |
| Offer new classes     | Off              | A tutor offers a weekly class to a family they teach, for a sibling ([New Class Offers](new-class-offers.md)).      |

The standard setting applies when no scope has a rule, so every academy, including new ones, behaves
as before until someone changes it.

**Propose extra lessons** also has settings (weekly limit, look-ahead, staff approval, pay-after
payment on acceptance), edited under the grid and explained in
[Extra Lesson Proposals](extra-lesson-proposals.md#turning-it-on). Saving settings keeps the switch, and
switching keeps the settings. **Offer new classes** has one setting, staff approval, explained in
[New Class Offers](new-class-offers.md#turning-it-on).

**Invite families** is set for every tutor or one tutor only: a link brings a family to a tutor, not
to one subject, so its subject cells show "—" and the API refuses a subject rule for it.

## Where To Change It

- **Every tutor, or every tutor of a subject:** Admin → Settings → **Tutor options**. The page
  has a card for each group: **What tutors may do** (the grid; each change saves at once), and
  the academy's **Extra lessons tutors propose** and **New classes tutors offer** settings, which
  save together from a bar under each card with **Discard** and **Save**.
- **One tutor, or one tutor in one subject:** Admin → Users, open the tutor, then the
  **Self-service** tab. It has one card for each option, with a row for all their subjects and,
  where the option is set by subject, one for each subject. Each row shows what applies now
  (**On** or **Off**) and where it comes from, and the choice to change it
  ([ADR-040](../decisions/040-admin-polish-no-extra-fees-and-org-add-ons.md) §4). The tutor's
  invitation link sits in the **Invite families** card.

Each cell offers the inherited value, **On** or **Off**. The inherited choice reads as the value and
where it comes from, for example "On · Academy default"; choosing it clears this scope.

## Which Setting Wins

The narrowest scope with a rule decides:

1. this tutor in this subject;
2. this tutor (all their subjects);
3. this subject (every tutor);
4. every tutor;
5. the standard setting above.

So "Off for Maths" and "On for this tutor in Maths" lets that tutor move Maths lessons while other
Maths tutors can't. Choosing the inherited value saves a rule with no value, which hands the decision
back to the next scope; earlier rules are kept for the audit trail, and the newest one at a
scope counts.

## Who Can Change It

Changing needs the `tutors.options` permission ("Choose what tutors do themselves"). Owners have it;
the migration adds it to an organization's Admin role where that role can update users. Staff don't
have it by default. The Settings page needs `tutors.options`; anyone who can open a tutor's page sees
their **Self-service** tab read-only.

Every change is recorded in the audit log as `tutor_options.updated`, for example "Turned off cancel
lessons for <tutor> in Maths", with the tutor's account attached to the entry.

## What Tutors See

When an option is off, the API refuses that action for that lesson, and the lesson menu leaves out
**Reschedule** or **Cancel** and says the academy handles it, so the tutor knows to message them.
Families are not affected: their own move and cancel rules are unchanged. Mobile tutors
reschedule and cancel from a session's ⋯ menu, which follows the same options. The **Self-service
lesson changes** add-on is above these options: while it is off for tutors, no tutor may do either
([Organization Add-ons](org-add-ons.md)).

## Checking It

- Database: `pnpm test:db supabase/tests/tutor_option_rules.test.sql`.
- API: `src/lib/tutor-options`, `src/lib/scope-rules` and `src/modules/booking/lesson-changes.service.spec.ts`;
  against a local database, `LIVE_SUPABASE_TESTS=1` with `src/modules/tutor-options/tutor-options.live.db.spec.ts`.
