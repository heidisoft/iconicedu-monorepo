# ADR-044 — One answer completes a lesson, and tutor pay is reviewed before it goes out

**Date:** 2026-12-30
**Status:** Accepted

Extends [ADR-037](037-teams-grant-permissions-on-what-they-look-after.md): teams that record attendance use the
same form as staff who approve it.

---

## Context

- Families are charged, and tutors earn, only once somebody says a lesson took place. Tutors and
  parents do not do this consistently, and nothing confirms a lesson by itself since
  `20260905080000_remove_session_completion_auto_confirm.sql`. An unanswered lesson was never
  charged or paid, and nobody was told.
- Parents are asked to confirm, but billing read only the student's and the tutor's answers. A
  parent's "complete" released nothing and a parent's report held nothing.
- Staff who record attendance but do not decide charges could only confirm a full lesson. They had
  no way to pass on an absence or a short lesson.
- A tutor's own word could earn the tutor's pay, and a payout was recorded with no check.

## Decision

1. **One answer is enough.** A lesson goes ahead for billing and pay once the tutor, the student, a
   parent linked to the student, or staff say it took place. In a group class a parent speaks only
   for their own child. A report from any of them holds the lesson until staff settle it.
2. **Silence is never a yes.** Billed sessions nobody answered within three days are counted on the
   staff home page and open in Completed sessions under **Nobody confirmed**.
3. **Attendance staff hand over what changes a charge.** With `classrooms.attendance` alone, a full
   lesson is confirmed at once. An absence or a short lesson is saved in
   `session_attendance_proposals` and holds the lesson until someone with
   `classrooms.approve_attendance` (**Approve attendance**) decides. They cannot change a decision
   already made, or delete the answers or session behind it. That one permission covers this step and opens nothing in billing. It decides what
   a family is charged, so only owners give it, it is off for Admin and Staff, and a team cannot
   hold it. Roles that had both `billing.operate` and `classrooms.attendance` were given it.
   A decision can be undone for one minute by whoever made it, before billing applies it, so no
   credit or charge has moved. After that it is corrected with a new decision and a reason, never
   removed.
4. **Tutor pay is approved before a payout.** Someone with `billing.close` looks at each tutor's
   month, with who confirmed each lesson, and approves it. The API refuses a payout, and leaves the
   tutor out of the payroll CSV, without an approval of exactly the current lessons and amounts
   (`tutor_payout_reviews.fingerprint`). Paying more than was approved needs a note.
5. **Older sessions belong to approvers.** Anyone who records attendance can look at one class's
   older months, but only `classrooms.approve_attendance` changes sessions older than three months.

## Alternatives considered

| Option                                      | Why rejected                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------- |
| Confirm unanswered lessons after three days | Removed before on purpose; it charges families for lessons that may not have happened |
| Need both the tutor and the parent          | Neither answers reliably, so most lessons would wait for staff                        |
| Need staff to approve every parent's answer | Work on every lesson; the payout review covers the doubtful ones                      |
| Let attendance staff decide absences        | It changes what a family pays, so an owner chooses who does it                        |
| Keep it under `billing.operate`             | Approving absences would also give someone bookings, bills and payments               |
| Approve single lessons rather than a month  | More steps for the same check; payouts are made by month                              |

## Consequences

### Positive

- A parent's tap is useful, so fewer lessons wait for staff.
- Pay that rests only on the tutor's word is visible before money is sent.
- An approval cannot go stale: any change to the lessons or amounts asks for a new one.

### Negative / trade-offs

- One more step before each payout, and again after a late change.
- The person who approves may also record the payout. A small academy may have only one.

### Risks

- Lessons that only a parent confirmed before this change become charged on the next sweep. No
  organization is live on this branch, so there is no backlog to protect.
- A tutor's confirmation alone still charges the family straight away. The family can report it,
  which holds the charge.

## References

- [Tutoring booking and billing](../operations/tutoring-booking-billing.md)
- `supabase/migrations/20261231150000_attendance_handoff_and_payout_reviews.sql`
- `supabase/migrations/20261231160000_approve_attendance_permission.sql`
- `supabase/migrations/20261231170000_undo_attendance_decision.sql`
