# ADR-043 — Prices by tutor, subject and grade, and currency agreed at sign-up

**Date:** 2026-12-28
**Status:** Accepted and built 2026-12-28 (§10)

This changes parts of three decisions:

- [ADR-035](035-one-family-pricing-rule-in-the-familys-currency.md): a new family whose currency the
  academy doesn't offer is no longer moved to the academy currency without anyone being told.
- [ADR-026](026-family-price-separate-from-tutor-pay.md) step 2c: a tutor's sign-up rate is checked
  against the academy's range, and can differ by subject and grade.
- [ADR-018](018-notice-before-class-price-increases.md): tutors no longer propose a rate for one
  class. The family's notice before an increase stays.

It keeps [ADR-042](042-class-prices-group-billing-and-self-service-lesson-changes.md) §2 and §4: a
class can override both what the tutor is paid and what the family pays. It also keeps the rule that
tutors never see what families pay, and families never see tutor pay.

---

## Context

**Our prices depend on the tutor, the subject and the grade, and the system can't store the grade.**
For example, families pay $15 an hour for Ms Dinesha's Math in middle school and $12 in elementary
school. Today a price can be set for "Ms Dinesha, Math" only. Staff would have to correct it in
every class.

The grade itself is already known: each student has one, booking requires it, and tutors list the
grades they teach. Pricing just never reads it: not in tutor rates, family prices, sign-up requests or
quotes.

Six more questions about currency and rates were checked against the code on 2026-12-28.

| Question                                                  | Today                                                                                                                               | Gap                                                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1. Do we ask tutors for a pay currency and rate?          | **Yes**, both required, on web and mobile. Any currency and amount is accepted. Staff with `billing.close` are notified and approve | The academy's range is neither shown nor checked. Nothing marks a currency with no range. No case |
| 2. Do we ask parents for a currency?                      | **No.** It is taken from their country. They can change it later in Preferences                                                     | A currency the academy doesn't offer silently becomes the academy currency. Nobody is told        |
| 3. Can staff set family prices per currency?              | **Yes**, per subject, per tutor, and per tutor in a subject. Booking quotes in the family's currency                                | The price isn't saved on the class, and the class form uses the wrong currency (below)            |
| 4. Is tutor pay changed only in the tutor's profile?      | **No.** Also in the class's Billing tab, per student in a group, and by the tutor for one class                                     | It has several editors, and none by grade                                                         |
| 5. Is the family's price changed in the classroom?        | **Yes**, since ADR-042                                                                                                              | Only in the academy currency                                                                      |
| 6. Are academy defaults in Subjects and Payment settings? | **Mostly.** They can't differ by grade                                                                                              | The rate range is per subject only, so an academy can't publish one range for a currency          |

### Problems found while checking

1. **A class's price is shown and saved in the academy's currency, not the family's.** ADR-042 §2
   says it is in the family's. For a family billed in AUD by a USD academy, staff type USD and it is
   converted each month. This is a bug.
2. **A converted price can move after booking.** Lessons in the booking quote keep their price.
   Later lessons are priced again, and an academy amount is converted at each month's rate, so the
   family's price can change with nobody changing it.
3. **A tutor can finish sign-up without a pay request.** The profile is saved first and the request
   second, and the step counts as done once subjects and grades are saved. If the second call
   fails and the tutor leaves, they are never asked again.
4. **A tutor's new rate doesn't reach their existing classes.** Subject rates are locked at booking.
   This is deliberate, but the tutor's page doesn't offer a way to include existing classes, so
   staff change each one.
5. **The class page is looser than the tutor page about family prices.** ADR-040 §3 shows them only to
   people with a staff profile who can set prices. The class endpoint checks only `billing.view`, so a
   tutor whose own role includes billing access could read them. A team can't give that access.

### Where it is more complicated than it needs to be

- Family price rules exist at six levels (student, class, tutor in a subject, tutor, subject,
  academy), each with up to three methods. Tutor pay has five levels.
- A tutor's rate is per lesson of the subject's standard length, their sign-up rate is per hour, and
  a family's price is per hour.
- A tutor's pay and what families pay for them are in separate sections of the Rates tab, so staff
  can't see or set the pair together.

## Decision

### 1. A price is for a tutor, a subject and grades

**One table on the tutor's Rates tab** holds what they are paid and what families pay for them:

| Subject | Grades              | Tutor is paid | Family pays | Academy keeps |
| ------- | ------------------- | ------------- | ----------- | ------------- |
| Math    | Elementary (K to 5) | LKR 2,000     | $12.00      | about $5.75   |
| Math    | Middle (6 to 8)     | LKR 2,400     | $15.00      | about $7.50   |
| Science | All grades          | LKR 2,000     | $12.00      | about $5.75   |

(Example at LKR 320 to the dollar. All amounts are per hour.)

- **Grades** is one grade, any range from one grade to another, or all grades. Quick picks for
  elementary (K to 5), middle (6 to 8) and high school (9 to 12) fill in the range. Labels follow the
  country, as elsewhere ("Year 3", "Class III").
- A currency picker switches **Family pays** between the currencies the academy offers. A note under
  the table says that amounts without a price of their own in that currency are converted.
  **Academy keeps** is in the family's currency too.
- **Tutors** see the same table for themselves, without the last two columns, and propose their rate
  for a subject and grades in their own currency. **Staff** can edit both amounts in one row and save
  the whole table once, with one start date and reason.
- Settings → Subjects → a subject has the same table for its defaults, by grade.

**How it is stored.** `tutoring_pricing_settings` gets a nullable `grade_id`; empty means all grades.
A range is saved as one row per grade, and the page joins neighbouring grades with the same amounts
back into a range. So two ranges can never overlap, changing one grade inside a range just works, and
finding a price is an exact match. Existing rows have no grade and keep working for every grade.
Grades are allowed on a subject's and a tutor's-subject's rate, family price and margin.

**Which price wins.** Tutor pay and family price each use the first that exists. For a class already
booked, the price agreed at booking (§5) comes between levels 2 and 3 on the family's side.

| Order | Level              | Tutor pay                  | Family price               |
| ----- | ------------------ | -------------------------- | -------------------------- |
| 1     | Student in a class | Class override             | Class override             |
| 2     | Class              | Class override             | Class override             |
| 3     | Tutor + subject    | The grade, then all grades | The grade, then all grades |
| 4     | Subject            | The grade, then all grades | The grade, then all grades |
| 5     | Academy            | One default per currency   | One default per currency   |

A tutor's "all grades" price beats a subject's price for the grade: what was agreed with a person wins
over a general default. A newer "all grades" price doesn't replace a grade's own price; the table shows
both, and clearing a row returns it to the next level.

**Where each amount is changed.**

| Amount                                                         | Changed in                            |
| -------------------------------------------------------------- | ------------------------------------- |
| A tutor's pay, pay currency and family prices, by grade        | The tutor's profile → **Rates**       |
| A different amount for one class or student, either side       | The class → **Billing** (§5, §6)      |
| Defaults for a subject, by grade, and the subject's rate range | Settings → **Subjects** → the subject |
| Academy defaults and range, currencies offered to families     | Settings → **Payments**               |

### 2. Tutors: currency, then rate, with the academy's range

The sign-up step stays where it is and keeps using `tutor_pay_requests`.

1. The tutor picks a currency, starting from their country's. Mobile gets the same list as web
   instead of a typed code.
2. The page shows the academy's range for that currency, per hour, and the tutor enters **one rate**.
   That is enough. **Different rates by subject or grade** opens the table from §1, filled in with
   that rate and only the subjects and grades they just chose.
3. What happens next depends on the range. If any rate needs review, the whole request does:

| Range for that currency                | Result                                                                             |
| -------------------------------------- | ---------------------------------------------------------------------------------- |
| Rate inside it, approval required      | Sent to staff, as today                                                            |
| Rate inside it, approval not required  | Approved at once                                                                   |
| Rate outside it                        | Not accepted; the page repeats the range                                           |
| Range set, but tutor proposals are off | Accepted and sent to staff                                                         |
| **No range**                           | Accepted and marked **Needs review**. Staff are notified and a case is opened (§4) |

- A pay request gets lines (subject, grade, hourly rate). Staff approve them all together, and can
  correct a line first. Today's single rate becomes one line for all subjects and grades.
- The academy can publish one range per currency under Payments → Rates. A subject's own range
  wins for that subject. The table already has organization-wide rows; only the form and the API
  input are missing. Sign-up checks each line against the subject's own range, or the academy's when
  it has none, and approval checks again. The academy's range is per hour; its default rate stays
  per lesson. Ranges aren't by grade: one range wide enough for every grade is simpler, and staff see
  each rate anyway.
- After sign-up, a tutor asks for other rates in the same way, from their Rates tab.
- If a rate can't be approved at once, for example because the pay currency can't change this month,
  the request goes to staff instead.
- The step is done only when a pay request or an approved rate exists. Tutors who signed up
  before this aren't sent back; staff see "No rate asked for" on their Rates tab.
- A tutor waiting for review can finish sign-up. Families can't book them where there is no rate
  to price a lesson with, as today.

### 3. Parents: ask for the currency, and never swap it silently

The location step asks **"Which currency would you like to pay in?"** after the country, on web and
mobile. It starts on the country's currency and saves to the existing
`profiles.preferred_currency`. Currencies the academy offers come first.

| The parent chooses                                       | Result                                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------------------- |
| A currency the academy offers                            | It becomes the family's currency. Booking works as usual                    |
| One it doesn't offer, or a regional one with no card yet | Sign-up finishes. The family is **waiting for a currency** and a case opens |

While a family is waiting:

- Booking lists every subject as a **class request**, using the `requestableSubjects` list it already
  has. Slot search and holds refuse on the server too, with `family_currency_unavailable`, including
  when staff book for the family.
- The parent is told: "We don't take payments in LKR yet. We've told the academy. You can request a
  class now, and we'll be in touch about payment."
- Waiting ends when staff offer the currency, staff choose another for the family, the parent picks
  an offered one, or, for a regional currency, they save a matching card. Billing shows the parent
  what they are waiting for, and lets them use the academy's currency instead.
- Staff can't start monthly billing for the family's existing classes either, for the same reason.

"Waiting" isn't a new status column. It is worked out: the first guardian's preferred currency
can't be used, and the family has no stored currency, billing account or hold. Existing families
who have booked or paid are therefore not affected. A billing account opened only to save a card
doesn't count, or saving a card would put the family in the academy's currency.

### 4. Cases use support requests

No new queue. A case is a support request, opened the way class requests already are: a message in
the person's own support channel, which the existing routing picks up.

| Case                        | Category    | Also notified                 | Links to              |
| --------------------------- | ----------- | ----------------------------- | --------------------- |
| Tutor rate with no range    | `tutor_pay` | Staff with `billing.close`    | The tutor's Rates tab |
| Family currency not offered | `billing`   | Staff with `billing.settings` | The currency settings |

- It goes to the team the category is sent to, otherwise to the person's dedicated staff member.
  With the dedicated staff add-on off there is no team, so it waits in the shared queue. The staff
  notice is sent either way.
- One open case per person and category. Asking again adds a message to it.
- A parent's choice is sent once a day for each currency, however often they change their mind. The
  notice links to the currency settings because at sign-up there may be no family yet.
- Opening a case never blocks sign-up. A failure is logged and isn't retried, but the staff notice
  still goes out.
- The case text has the currency and the amount the tutor asked for, never family prices.

### 5. The family's price is saved on the class at booking

- The quote uses the student's grade, and the grade is kept on the hold and the enrollment so later
  lessons are priced the same way.
- The hourly price quoted, before discounts and tax, is kept on the hold and copied to the enrollment
  (`agreed_hourly_minor`), in the family's currency. Staff see it as **Agreed at booking**. Starting
  billing for an existing class does the same. It isn't a class override, so an override can be
  added over it and ended again.
- A group class priced by a margin has no agreed price, because what each family pays depends on
  how many students there are.
- Discounts and tax still apply on top, as today, so they aren't counted twice.
- The price then stays the same until staff change it. It no longer moves with exchange rates, with
  a subject's default or with the tutor's pay. The academy's share takes those changes.
- Staff override it with an amount in the family's currency. In a group whose families pay in
  different currencies, the class has **one price per currency**, listing the currencies in use. A
  single student can still have their own.
- When staff move a family to another currency, the same form asks for the new class price, filled
  in with the current quote. Without this, the class would fall back to the subject's default.
- **When something about the class changes, the family's price doesn't move by itself.** If the student goes up a grade,
  or the tutor or subject changes, staff see "The usual price is now $15.00" with **Use it** and
  **Keep $12.00**. Many students change grade at once, so Billing also lists them all, with one
  button to update the ones ticked. The list leaves out students whose new grade costs the same.
- Each accepted change is a dated `tutoring_enrollment_changes` row, so earlier lessons keep theirs.
- ADR-018's notice still applies to an increase.

### 6. Each class shows both amounts, and can override either

As soon as a class exists, its Billing tab has one row per student:

| Shown                                         | Example                                                |
| --------------------------------------------- | ------------------------------------------------------ |
| Family pays per hour, and where it comes from | A$60.00, set at booking                                |
| Tutor is paid per hour, and in what currency  | LKR 2,400, from Ms Dinesha, Math, Grades 6 to 8 (link) |
| Exchange rate, when the currencies differ     | This month's rate, or "estimated" until locked         |
| The academy keeps                             | In the academy currency, and it says if negative       |

- **Change prices** is ADR-042's form: tutor pay in the tutor's currency, family price in the
  family's, one start date, one reason. Either can be left alone. It is read-only without
  permission.
- Ending an override returns tutor pay to the tutor's rate, and the family price to the one agreed
  at booking. **Use the usual price now** instead agrees today's usual price from a date.
- An override belongs to the class, not the tutor. When the tutor changes, the form asks whether to
  keep a tutor pay override, because it may be in another currency.
- **A group class with mixed grades** pays the tutor the average. With two students, one at a grade
  paid 10 and one at a grade paid 14, each student's share is half of their own grade's rate: 5 and
  7, so 12 for the lesson. A class override replaces this with one amount.

### 7. Changing a tutor's rate reaches the classes staff choose

- Saving a rate asks **New classes only** (the default, as today) or **Also these classes**. The list
  has only that tutor's classes in the subject and grades being changed. Choosing them writes class
  overrides, so staff don't open each class.
- A tutor still has one pay currency for a month. Staff can prepare rates in another before switching.
- Tutors propose rates by subject and grade, not for one class. Pending class proposals are decided
  before that form goes.

### 8. Fewer rules, one unit

- **"All subjects" for one tutor goes** from family pricing. An existing one is copied to each subject
  they teach or have a class in, for the dates it applied there
  (`20261231130000_tutor_prices_by_subject.sql`). The old rows stay as history. The levels are the
  five in §1.
- **Defaults and tutor prices keep the three methods** (fixed, tutor's rate plus an amount, plus a
  percentage), but the table opens on a fixed amount. A class only has an amount.
- **Every screen shows and takes rates per hour.** Storage stays as it is, so past charges don't
  change; the API converts, using the rounding that pay requests use.
- Retired class margins stay readable for old lessons and are never written.

### 9. Who can see and change what

No new permissions.

| Action                                                | Needs                                     |
| ----------------------------------------------------- | ----------------------------------------- |
| See a class's money summary                           | `billing.view`                            |
| See the family price there                            | `billing.view` and a staff profile        |
| Change a family's price, a tutor's rate, or a default | `billing.settings`                        |
| Approve a tutor's requested rate                      | `billing.close`                           |
| Move a family to another currency                     | `billing.operate`                         |
| See own pay                                           | The tutor. Never the family price         |
| See own price                                         | The family. Never tutor pay or the margin |

Staff with `billing.view` already see families' bills, so the class shows them the price without
`billing.settings`. The **Family pays** and **Academy keeps** columns on a tutor's page keep
ADR-040 §3's stricter rule: `billing.settings` and a staff profile. The API leaves them out for
everyone else, including the tutor.

The API checks these, not only the page. A user without access gets no Rates or Billing tab.

### 10. Build order

All seven steps were built on 2026-12-28, each with its tests. No feature flags: nothing on this
branch is live.

1. **Fix the class price currency** (problem 1), with a database test for a family billed in another
   currency, and require a staff profile to see family prices there (problem 5). Worth doing even if
   the rest waits.
2. **Prices by grade** (§1): the column, the price lookup and the grade on holds and enrollments, then
   the table for staff on the tutor and subject pages.
3. Save the price at booking, and offer the usual price when the grade, tutor, subject or currency
   changes (§5).
4. The class's money summary and overrides in the right currencies (§6), and the class picker when a
   tutor's rate changes (§7).
5. Tutors propose by grade, and sign-up checks the academy's range (§2).
6. Opening cases (§4), then the parent's currency step and request-only booking (§3).
7. Drop the "all subjects" level (§8). Last, because it moves saved data.

### 11. Confirmed on 2026-12-28

1. **A tutor's raise doesn't raise the family's price.** After §5 the academy's share shrinks until
   staff also change the class. The Rates tab warns when a class would lose money.
2. **Tutors lose the per-class rate proposal** (§7). Staff still override a class.
3. **A rate outside the range is refused at sign-up,** rather than sent for review.
4. **Moving up a grade doesn't change a price by itself** (§5). Staff accept the new price.

## Alternatives considered

| Option                                                | Why rejected                                                                                        |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Store a price against "elementary" or "middle"        | A single grade, or 3 to 5, wouldn't fit, and the names differ by country                            |
| Store a range as from and to on one row               | Ranges can overlap, and changing one grade inside a range means splitting rows                      |
| Academies define their own grade groups               | One more thing to set up first. Any range can already be picked                                     |
| Raise the price when a student's grade goes up        | A family's bill would change because someone edited a profile                                       |
| Family prices for a tutor on the subject page         | People think "Ms Dinesha, Math, middle school". Pay and price belong side by side                   |
| Block sign-up when a currency isn't offered           | We would lose the family or tutor before staff could help                                           |
| Bill the family in the academy currency until it is   | That is today's silent swap, and the currency can't be changed by the family once a class is active |
| A new "review" table and screen for currency cases    | Support requests already have owners, teams, status, notes and reminders                            |
| Show the inherited price without saving it at booking | Staff would see a price that can change next month without anyone changing it                       |
| Convert the tutor's range from another currency       | The academy hasn't agreed to that amount. A person should look                                      |
| Store every rate per hour now                         | It means rewriting rows that past charges point to. Converting at the edge gives the same screens   |
| A separate permission for class prices                | No academy has asked. It can be split from `billing.settings` later                                 |

## Consequences

### Positive

- Prices match how the academy sells: by tutor, subject and grade.
- Most classes need no override, because the right price is found at booking. Those that do have one
  form for both amounts.
- A family's price is what they agreed to, in their own currency.
- Staff hear about an unsupported currency on the day someone signs up, not at the first bill.
- Little is new: pay requests, support requests, class requests and class prices all exist.

### Negative / trade-offs

- Staff act on grade changes each school year. The list in Billing keeps that to one screen.
- A price for a range is several rows, so its history is grouped by save.
- A new subject default no longer reaches existing classes through later lessons. Staff change those
  classes themselves.
- The academy carries the exchange rate risk between a family's fixed price and the tutor's pay.
- Parents answer one more question at sign-up.

### Risks

- Seven places ask for a price. If one leaves the grade out, it would quietly use the "all grades"
  price and the family would see two prices. The grade is therefore a required input to the price
  lookup, empty only on purpose, and a test compares search, hold, charge and preview for one student.
- A student with no saved grade, possible in classes set up by staff, gets the "all grades" price.
  Starting billing asks for the grade first.
- The saved hourly price must give exactly the quoted lesson price after rounding, or a family is
  charged differently from what they accepted. Tests compare the two for 30, 45, 60 and 90 minute
  lessons, with rounding steps, discounts and tax. If a length can't be matched, the class keeps the
  quote's lesson price for that length.
- Request-only booking enforced only in the app could be bypassed, so the hold endpoint checks it.
- A subject added to a tutor later no longer gets their old "all subjects" price. It uses the
  subject's until staff set one.
- "All subjects" prices are copied for each currency on its own. If a tutor has their own price in one
  currency and a later "all subjects" price in another, the newer one wins in that subject. Staff
  should check those tutors' Rates tab.

## References

- Review questions, 2026-12-28, and the follow-up on prices by grade.
- ADR-018, ADR-026, ADR-027, ADR-035, ADR-036, ADR-040, ADR-041, ADR-042.
- Tutor sign-up rate: `apps/api/src/modules/billing/tutor-pay-requests.service.ts`
- Rate range: `apps/api/src/modules/billing/tutor-rate-bounds.ts`
- Family currency: `apps/api/src/modules/billing/family-currency.ts`
- Class prices: `apps/api/src/modules/billing/billing-pricing.service.ts`
  (`getClassroomBilling`, `publishClassroomPrices`)
- Grades: `packages/shared-types/src/shared/grades.ts`
- Price lookup: `apps/api/src/modules/billing/tutoring-pricing-reader.ts`
- Booking options: `apps/api/src/modules/booking/booking-slots.service.ts`
- [Tutoring booking and billing](../operations/tutoring-booking-billing.md)
