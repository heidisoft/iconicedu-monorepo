# ADR-029 — Dedicated staff for families and classrooms

**Date:** 2026-12-21
**Status:** Accepted (all phases built 2026-12-21)

Builds on [ADR-012](012-granular-permissions-and-editable-builtin-roles.md) (permissions),
[ADR-016](016-review-support-and-hosting-follow-roles.md) (support follows a permission) and
[ADR-028](028-conversation-types-and-one-access-rule.md) (support requests).

The work is in [plan/feature-dedicated-staff-1.md](../../plan/feature-dedicated-staff-1.md).

---

## Context

An academy wants one or a few staff members to look after each family and each classroom. Parents
should know who to ask, and staff should know what is theirs.

Nothing records this today:

- **Everyone is told about everything.** A new support question goes to everyone who can answer it. A
  message nobody has opened goes to every owner, admin and staff member. A disputed lesson goes to
  every staff profile. In a larger academy, each person can assume someone else has it.
- **Ownership starts again with each question.** A support request can have an owner, but the next
  question from the same family starts with none.
- **Staff can't list what is theirs.** Classrooms and families have no "mine" view.
- **Parents don't know who to ask.** They can message staff only when that person is in their child's
  class.

The nearest workaround is to add staff to classrooms as participants. That gives them the
classroom's unread messages and lists them as members, and it does nothing for families.

## Decision

### 1. An assignment records responsibility, never access

Assigning someone gives them **no** permission and shows them nothing new. Permissions decide what a
person may do; an assignment decides who is told first and whose list it appears in. Someone
assigned without the right permission is skipped, and the admin screen says so.

This keeps ADR-012's rule that access comes from roles alone. It also makes a wrong assignment
harmless: the worst result is a misdirected notice.

### 2. One lead, and a team of any size

Each family and each classroom can have:

- **one lead**, who owns its new questions; and
- **any number of team members**, who see it in their lists, hear about new questions and cover for
  the lead.

A single lead avoids "I thought you had it". Both are optional, and an academy that assigns nobody
keeps today's behaviour.

### 3. One table with a real link to each target

`staff_assignments` holds the staff profile, the role (`lead` or `team`), and exactly one of
`family_id` or `learning_space_id`. A partial unique index allows one active lead for each target.
Ending an assignment sets `ended_at` instead of deleting the row, so there is a history. Clients
cannot read or write the table; the API does both.

### 4. The classroom's staff come first, then the family's

| What happened                               | Who it belongs to                                                 |
| ------------------------------------------- | ----------------------------------------------------------------- |
| Something in a classroom                    | That classroom's staff; if none, the staff of the family involved |
| A support question from a parent or student | Their family's staff                                              |
| A support question from a tutor             | Nobody in particular, as today                                    |

When a student belongs to two families, such as separated parents, a parent's question goes to that
parent's own family staff. A student's own question goes to both families' staff, and is owned only
if both have the same lead. Neither family is shown the other's contact.

### 5. There is always someone to hear about it

If no assigned person is active, available and permitted, the notice goes to everyone who gets it
today. The 24-hour reminder for unanswered support questions still goes to everyone who can answer.
While a question has no owner and no followers, each later message from the person who asked is
announced the same way as the question itself. An assignment changes who hears first, and can never leave a question with nobody.

### 6. Confidential requests ignore assignments

A confidential request or a child-safety report may be about the family's own contact. These keep
going to `support.confidential` holders only. An assigned person is not told that one exists.

### 7. The academy chooses what families see of their contact

Parents can see the lead of their family, and of their children's classrooms, as **Your contact**. A
setting has three values, strictest first:

- **hidden**: nothing is shown;
- **support** (the default): the contact is shown and messages go through support, where a question
  has an owner, a status and cover;
- **direct**: the parent may also start a direct message with them.

The organization sets it, and a family or a classroom can have its own. When both have one, the
stricter applies to that classroom's contact, so opening a group class never overrides a limit set on
one family. While a contact is away, new messages from the card go to support whatever the setting.

A parent should know who to ask without looking for it, so **support** is the default and the contact
is always within reach: in the web sidebar on every page, at the top of Messages on mobile, and on
Home. **Ask a question** opens a small composer where the parent is, naming who will answer; it sends
a new support question (`POST /staff-assignments/my-contacts/ask`), so the question has an owner and
cover as any other does. An academy that hasn't told its staff their names will be shown chooses
**hidden** first.

Assignments still give staff no access (section 1). `direct` lets the parent start a conversation; it
shows the staff member nothing new.

### 8. Assigning is its own permission

`staff.assign` (**Assign dedicated staff**) is held by Owner and Admin by default, and can be given
through any role. Changes are written to the organization audit log.

### 9. A new family is noticed, and its waiting questions are picked up

A parent has no family record until they add or invite their first child, so a family appears some time
after sign-up, and nothing used to announce it.

- **Staff Home counts families that need a lead**, for people who can assign one.
- **An organization can choose a lead for new families.** It is off until someone is chosen. It covers
  only families created after the choice, and each one once, so a lead removed by hand stays removed.
  If that person can't act, the family needs a lead as before.
- **Waiting questions follow the family.** When someone is assigned, or a parent or child joins a
  family that has staff, its open questions without an owner go to whoever would own a new one. The
  database does this, because staff and family members can arrive in either order. Confidential
  questions never move (section 6), and a question that has an owner keeps them.

A parent without a child still can't be assigned to anyone. Their questions go to everyone who answers
support, and to the lead once there is one. New classrooms get no default lead: a classroom without
staff already falls back to its families' (section 4).

### 10. Suggest a lead, and measure whether leads help

- **A suggestion, never an assignment.** A family without a lead is offered the person who can answer
  support, isn't away and leads the fewest families. An admin confirms it. Load is the only signal
  recorded, so anything automatic would guess.
- **A Dedicated staff report** under `reports.people`, not `reports.view`, because it names staff and
  families (ADR-022 keeps names out of the overview). It shows each person's families and classrooms,
  the families that need a lead, and the median first reply for families with and without a lead
  when they asked, read from the assignment history.

## Alternatives considered

| Option                                                            | Why rejected                                                                                                                                            |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add staff to classrooms as participants                           | Lists them as class members with its unread messages, and does nothing for families.                                                                    |
| Limit staff to the families and classrooms they are assigned      | Changes who can see what in every read path, and cover would need an access change. It can come later in its own ADR if an academy needs it.            |
| A `lead_staff_id` column on families and classrooms               | Holds one person, with no team and no history.                                                                                                          |
| One table with a target type and an id                            | The database can't check that the target exists or clean up after it.                                                                                   |
| Assign families only, and work out classrooms from their students | A group class has several families, and some academies organise staff by subject or classroom.                                                          |
| Assign classrooms only                                            | Billing and general questions belong to a family, and a new family has no classroom yet.                                                                |
| Always a direct message between the parent and their contact      | No owner, status or cover. An academy can choose it, but it isn't the default.                                                                          |
| Several equal owners                                              | Nobody is clearly responsible, which is today's problem with fewer people.                                                                              |
| Create a family at sign-up                                        | Would let a parent without a child have a lead, but fills lists and reports with families that have no students. Everyone hears their questions anyway. |
| Turn the lead for new families on by default                      | There is no safe guess at who it should be, and one person would get every new family without agreeing to it.                                           |
| Assign automatically from the start (round robin)                 | Needs capacity and working hours, which aren't recorded. Offered later as a suggestion.                                                                 |

## Consequences

### Positive

- Every new question from an assigned family has an owner at once.
- Staff see their own families and classrooms first, and get fewer notices meant for others.
- Families have a named person, and questions keep their history when that person changes.
- A new family is noticed, or has a lead from its first child.

### Negative / trade-offs

- Someone has to keep assignments up to date. Handover tools and an "unassigned" view limit the work.
- Assigned staff can still see families that aren't theirs, if their role allows it.
- Fewer people see each new question straight away, so a slow lead is noticed later. The 24-hour
  reminder is the backstop.
- A parent who sends several messages before anyone takes the question notifies everyone each time.
  Before, only the first did. Missing one was judged worse; taking or following the question stops it.
- A lead for new families collects all of them until someone reassigns some. There is no limit.

### Risks

- **A lead leaves or is away.** Section 5 covers notices. Families see the lead's name only once
  cover and handover are built.
- **Staff take an assignment as a privacy limit.** The screens need to say that it isn't one.
- **Routing hides a question.** Each routed notice needs a test in which no assigned person can act.

## References

- [Implementation plan](../../plan/feature-dedicated-staff-1.md)
- [Support Queue](../operations/support-queue.md)
- `apps/api/src/lib/support/support-notifications.ts`, `apps/api/src/lib/messages/message-activity.ts`
  and `apps/api/src/modules/session-completions/session-completions.service.ts`: the notices sent to
  all staff today
- `supabase/migrations/20261226200000_support_requests.sql` (`support_track_message`)
