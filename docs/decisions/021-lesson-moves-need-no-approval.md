# ADR-021 — Lesson moves need no approval, and a family can answer a tutor's move

**Date:** 2026-12-15
**Status:** Accepted

---

## Context

Families and tutors can both move a lesson. A family can only pick times its tutor is free. A tutor
can pick any time nothing else takes, inside or outside their weekly hours, so a family can be given
a time it never agreed to. With one move per lesson, the family could not pick another, and a
move to the next day could leave it little time before a cancellation was charged.

An approval step would protect the family, but every move would wait for someone, and a lesson could
come due while its time was still undecided.

## Decision

1. **No move needs approval.** The new time stands at once, and everyone in the classroom is told.
2. **After any tutor move, the family can cancel free until the lesson starts.**
3. **The family can also pick another time once.** This adds to the one make-up per lesson in
   [ADR-019](019-late-cancel-allowance-with-tutor-share.md): a lesson has at most one move by its
   tutor and one by anyone else. The time the tutor moved away from is not offered.
4. **Once the family picks, the usual terms apply to the new time.** It was their choice.

## Consequences

- A family that does nothing has a lesson at the tutor's time, charged as usual if it is missed.
- A tutor who moves a lesson can lose it without pay up to its start. They are told so before they
  confirm the move.
- `tutoring_lesson_changes.moved_by` records who made each move, and a unique index keeps the limit.
