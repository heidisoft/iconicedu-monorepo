# ADR-042 — Class prices, group billing, and lesson changes an academy switches on

**Date:** 2026-12-27
**Status:** Accepted 2026-12-27; built one step at a time (§9)

Supersedes three earlier decisions:

- [ADR-035](035-one-family-pricing-rule-in-the-familys-currency.md): a classroom's family price can
  be set again. Its rule that everything is priced in the family's currency stays.
- [ADR-041](041-lessons-change-in-the-classroom-and-a-plain-billing-page.md) §2, **on mobile only**:
  Home can change a lesson too, and tutors can change theirs on mobile.
- Billing being one-to-one only (`group_classroom` in classroom activation).

Extends [ADR-040](040-admin-polish-no-extra-fees-and-org-add-ons.md) §8 with a sixth add-on. Keeps
[ADR-026](026-family-price-separate-from-tutor-pay.md)'s rule that tutors never see what families pay.

---

## Context

A review on 2026-12-27 listed twelve changes. They fall into four groups.

**Prices are hard to set, and one save looked lost.**

- A class's Billing tab can change what the tutor is paid but not what the family pays. ADR-035
  sent special prices to discounts, which staff find indirect.
- Staff who save a class rate from a tutor's Rates tab see no change. The rate _is_ stored, as a
  `classroom_rate` starting on a later date (seven days ahead by default). The page looks for
  coming rates only among the tutor's own (`tutor_classroom_rate`), so it never shows staff's.
- Every subject needs its own default rate in every currency. There is no academy-wide default for
  tutor pay, though there is one for family prices.
- Group classes can't be billed monthly at all.

**Lesson changes are uneven.** The web has a ⋯ menu on each session. Mobile has buttons for the
paying guardian only, nothing for tutors, and nothing on Home. An academy that wants to make every
change itself can't switch families' changes off.

**Finding a time is hard work.** Booking and extra lessons show up to four weeks of times as one
long list.

**Smaller gaps.** "Your contact" is a card among conversations in mobile Messages. Browse channels
stays when Community channels is off. A family's page can rename the family but not edit its people.

## Decision

### 1. A saved rate always shows

A class's rates carry the next staff rate as well as the next tutor rate. Pages show whichever
starts first, with its date. Staff can start a rate today; the form starts on today, not next week.
An increase that needs notice still moves, and the page says so (#369).

### 2. A class's Billing tab sets both amounts together

One form, **Prices for this class**, has what the tutor is paid for a lesson of the subject's
standard length and what the family pays per hour, with what the academy keeps worked out as staff
type. Either can be left alone. Each amount says
where it comes from while it is inherited, and can go back to being inherited.

- `classroom_family_price` accepts an amount again, in the family's billing currency. 0 ends it.
- Both are saved by one request, in one transaction: a class never has half a change.
- The reason is one field for both. The separate "Agreement with tutor" box goes from this form;
  the reason is recorded as the agreement.
- Class margins stay retired. A price is an amount, not a formula.

### 3. Rates inherit, from an academy default per currency

| Most specific first | Tutor pay                         | Family price                             |
| ------------------- | --------------------------------- | ---------------------------------------- |
| Student in a class  | Set in the class (§4)             | Set in the class (§4)                    |
| Class               | Set in the class, or by the tutor | Set in the class                         |
| Tutor               | The tutor's subject rate          | The tutor's override, subject then all   |
| Subject             | The subject's default             | The subject's rule                       |
| Academy             | **New: a default per currency**   | The academy's rule, per currency (as is) |

A new kind, `organization_rate`, holds the academy's default tutor pay in one currency. It is set
under Settings → Payments → Rates, one row per currency tutors are paid in. A subject with no rate
in that currency uses it. Nothing is converted between currencies for tutor pay: a currency with no
default has none, and the page says so.

### 4. Group classes are billed like one-to-one classes

**One enrollment per student.** Each student in a group class is activated on their own, with their
own family, payment option, start date and credit. Everything after that (charges, bills, credit,
statements) already works per enrollment.

**Each amount can be set for the class or for one student.**

- **Family price for the class:** each student's family pays it.
- **Family price for a student:** replaces the class's for that student.
- **Tutor pay for the class:** what the tutor gets for the lesson, however many students are
  billed. It is split evenly between the billed students' charges, and any leftover cent goes to
  the first. Inherited subject and academy rates count as pay for the class too, so a tutor is
  never paid several times for one lesson by accident.
- **Tutor pay for a student:** replaces that student's share.
- **When no family price is set and a margin prices the class,** the margin goes on top of each
  student's share of the tutor's pay, not the whole of it. A tutor paid 40 with a margin of 5 and two
  students means 25 per family. Set a family price for the class to charge a fixed amount.

The number of students a lesson is split between is the enrollments in billing on the lesson's
date, not today's, so a student joining or leaving never changes a past lesson's pay.

**One family can't move everyone's lesson.** In a class with more than one student in billing,
families and tutors can't reschedule or cancel for themselves, and families can't book an extra
lesson. They are told to ask the academy. Staff changes apply to the session for every student.

### 5. Self-service lesson changes is an add-on

A sixth add-on, `lesson_self_service`: families and tutors reschedule and cancel their own lessons.
It has two switches of its own, **Families** and **Tutors**, both on when it is first turned on.

- Off, or off for that role: the API refuses with 403 and says the academy makes changes; the apps
  show no reschedule, cancel or make-up. Staff are never affected.
- It is above [ADR-032](032-tutor-self-service-switched-on-by-scope.md)'s options for a tutor or
  subject, which still narrow what a tutor may do.
- Extra lessons keep their own setting (ADR-025).
- The migration switches it on for organizations with monthly billing enrollments, which have these
  changes today.

Add-ons could only be on or off. `org_add_ons` gains `options`, a small object of named switches.

### 6. Mobile changes lessons from the session itself

Every session tile a person may change has a ⋯ menu with Reschedule and Cancel, in the classroom's
Sessions tab and on Home, for the paying guardian and for the tutor. A tutor must give a reason, as
on the web. The web keeps ADR-041's one place.

### 7. Times are picked by day

Booking and extra lessons, on web and mobile, show a strip of the next seven days starting today.
Picking a day shows its times, grouped into morning, afternoon and evening, with times from 22:00 to
05:00 in a **Late night** group at the end. Days with nothing free
are shown but can't be picked.

- **Booking:** when none of the seven days has a time, **Request a class** is offered in place of
  the list, with a link to the next opening. Booking no longer skips ahead to the first open week by
  itself.
- **Extra lessons:** the strip moves on a week at a time to the end of the four weeks offered.

### 8. Smaller changes

- **Mobile Messages:** the family's contact is a row like a direct message (avatar, name, one line),
  pinned to the top of **All** and nowhere else. Tapping it messages them, or opens the
  ask-a-question sheet where direct messages aren't allowed.
- **Browse channels** follows the Community channels add-on, on web and mobile, and its endpoint.
- **A family's page** edits the whole family in place: each guardian and child's details, how they
  are related, who is in it, and its classes. History stays on the same page and covers its people.
  - Editing a person or adding one needs `users.update` on the family and on that person, so a team
    can't bring in someone it doesn't look after.
  - A family always keeps a guardian and a child, and a child whose classes it pays for stays.
  - The history says that an email or phone changed, never what it is.

### 9. Build order

Each step has its own tests.

1. Saved rates show (§1).
2. Prices for this class (§2).
3. Academy default rates (§3).
4. Group billing (§4).
5. Self-service lesson changes add-on (§5).
6. Mobile lesson changes, Sessions and Home (§6).
7. Times by day (§7).
8. Messages, Browse channels and the family page (§8).

None of it is behind a feature flag: nothing on this branch has shipped (ADR-040 §11).

## Alternatives considered

| Option                                                      | Why rejected                                                                                                             |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Keep special prices as discounts only                       | Staff think in "this family pays 40". A discount has to be worked out backwards and moves when the rule under it changes |
| One enrollment for a whole group class, with several payers | Credit, bills, payment options and refunds are all per enrollment. It would need a second version of each                |
| Pay the tutor the full rate for every student by default    | Billing a group of five would pay five times the subject rate the day it starts                                          |
| Record tutor pay on one student's charge                    | If that student's lesson isn't billed, the tutor's pay disappears with it                                                |
| Convert one academy default into every currency             | Tutor pay would move with the exchange rate. A tutor paid in LKR is paid an agreed LKR amount                            |
| Let a family cancel only their child's place in a group     | Needs per-student attendance and a policy for the tutor's pay. Worth doing later, on its own                             |
| A feature flag, or a tutor option, for lesson changes       | It is the academy's own choice (ADR-040 §8), and families have no options of their own                                   |

## Consequences

### Positive

- Both sides of a class's price are set, and read, in one place.
- An academy can start with one rate per currency and only set exceptions.
- Group classes use the same bills, credit and reports as every other class.

### Negative / trade-offs

- Prices can again differ family by family, which ADR-035 wanted to avoid. The history says who
  set each one and why.
- When one student's group lesson isn't billed, the tutor isn't paid that student's share, as in a
  one-to-one class. Staff who want full pay set it per student or make an adjustment.
- On mobile a lesson can be changed from two places. Both open the same sheet.

### Risks

- Money code that assumed one enrollment per class would charge the wrong family. Group billing has
  database tests with two families in one class, covering charges, pay and staff cancellation.
- An academy that relied on families changing lessons, but has no enrollments yet, starts with the
  add-on off and must switch it on.

## References

- Review notes, 2026-12-27 (12 items).
- ADR-025, ADR-026, ADR-032, ADR-035, ADR-040, ADR-041.
