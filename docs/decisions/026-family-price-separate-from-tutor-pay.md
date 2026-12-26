# ADR-026 — Set the family price separately from tutor pay

**Date:** 2026-12-18
**Status:** Accepted (step 1 built 2026-12-18; step 2 built 2026-12-18). Step 2, item 2 superseded by [ADR-027](027-margins-for-tutors-paid-in-another-currency.md). Step 1, items 1, 3 and 6 (the five levels and the separate family price screens) superseded by [ADR-035](035-one-family-pricing-rule-in-the-familys-currency.md).

---

## Context

The academy thinks about prices from both ends: "families pay $15 an hour for this tutor's
class" and "this tutor in Sri Lanka gets LKR 2,000 an hour". The billing engine works from one
end only.

**How a price is made today** (`lesson-price.ts`, `effective-lesson-quote.ts`):

```
tutor pay  = tutor rate × lesson minutes ÷ base minutes
margin     = fixed amount, or a percentage of tutor pay
family pay = tutor pay + margin − discounts + tax
```

- Tutor rate, most specific first: classroom rate (staff agreement or the tutor's approved
  classroom rate), the tutor's approved subject rate, then the subject's default rate.
- Margin, most specific first: classroom, subject, academy. There is no margin per tutor.
- Discounts and offers come out of the margin. Tutor pay never changes.
- Everything is in the academy's one billing currency (multi-currency discovery, option A).
  Tutors and families can see an estimate in their own currency, but nothing is stored in it.

**What happens at sign-up and booking:**

1. **Academy sign-up** picks the billing currency, for example USD.
2. **Tutor sign-up** collects subjects, grade levels and weekly hours, but no rate. Until the
   tutor proposes their own rate (**Teaching → Rates**, where the subject allows it) or staff
   set one, the tutor is paid the subject's default rate.
3. **Family sign-up → Book a class:** each time shown is priced with the tutor's rate plus the
   margin. Holding a time locks that quote. Subject and academy rates stay locked for the
   enrollment. A classroom rate is read as of now and reprices unbilled lessons from its date,
   with notice before an increase (ADR-018).

**Why that doesn't fit the academy's prices:**

- **A price for a tutor can't be set before the first booking.** The classroom doesn't exist
  until a family books, so a new family is priced with the subject or academy margin. A $15
  price for one tutor's classes would need a subject margin of $15 minus that tutor's rate,
  which is wrong for every other tutor in the subject. A classroom margin can correct it only
  after the family has seen and locked the first quote.
- **The family price moves with the tutor.** Two tutors on different rates give families
  two different prices under the same margin, and every rate change moves the price.
- **A tutor's rate is entered in USD.** LKR 2,000 has to be converted by hand. The USD figure
  then drifts from what the tutor is actually paid as the exchange rate moves.
- **Tutor sign-up says nothing about pay.** A new tutor learns their rate only after they are
  approved and someone sets it.
- **A fixed margin doesn't scale with lesson length.** A 45-minute lesson gets 75% of the pay
  but the whole margin.

## Decision

Two steps. Step 1 is useful alone. Step 2 builds on it.

**The example this must support:** staff set the tutor's rate to LKR 2,000 an hour and the
family price for that tutor's classes to $15 an hour. A family signing up and booking that tutor
sees $15 from the first quote. The tutor is paid exactly LKR 2,000 an hour. The academy keeps
whatever is left, in USD.

### Step 1 — A family price per tutor, subject or academy (build now)

1. **A new pricing setting, `family_price`:** an hourly price for families, in the billing
   currency. It is effective-dated and audited like the other pricing settings, and needs
   `billing.settings`. It can be set at five levels, most specific first:

   | Level                | Example                             |
   | -------------------- | ----------------------------------- |
   | Classroom            | One family's class agreed at $14    |
   | Tutor in one subject | This tutor's Maths classes are $15  |
   | Tutor                | All of this tutor's classes are $15 |
   | Subject              | Maths is $18 whoever teaches it     |
   | Academy              | Everything else is $20              |

   The tutor and tutor-in-subject levels are what make the example work at sign-up: they are
   known when a family searches for times, before any classroom exists. They use the same
   scoping rule as automatic offers (ADR-023).

2. **The margin is derived.** Where a family price applies, each lesson's margin is
   `family price × lesson minutes ÷ 60 − tutor pay`, instead of read from the margin settings.
   Each lesson still stores tutor pay and margin separately, so discounts, offers, tax, locked
   pay, tutor earnings and the margin report work as they do now.

3. **Which wins.** The most specific level with either kind wins. Where a level has both a
   margin and a family price, the newer applies (a family price wins a tie), so switching back
   is just publishing the other kind. Tutors have no margin, so the order is: classroom, tutor
   in the subject, tutor, subject, academy. A classroom margin still overrides a tutor's family
   price. A family price of 0 ends it, and the same level's margin (or the next level) applies.
   With no family price at any level, pricing is exactly as today. The academy margin is no
   longer required to book: any level that sets the margin is enough.

4. **Negative margin.** If tutor pay is more than the family price, the lesson is still priced
   at the family price and its margin is negative (the `lesson_charges` margin check is
   dropped). The margin report already flags it as a loss lesson, as it does when discounts
   exceed the margin. Staff are warned, but not stopped, when they set a tutor family price
   below the tutor's pay, and the tutor's Rates page shows each subject's hourly loss.

5. **Booking and notice.** Booking quotes lock the family price as they lock the margin now:
   academy, subject, tutor and tutor-in-subject prices are read as of the quote, and a
   classroom family price, like a classroom margin, as of now.
   Price-increase notice (ADR-018) applies to a higher family price. A tutor's rate change no
   longer changes what families pay, so it needs no family notice when a family price applies.

6. **Screens.** **Admin → Users → [tutor] → Rates** gets a family price beside the tutor's rate
   (for the tutor, and per subject). **Settings → Subjects** and **Payments → Academy margin**
   offer "a fixed family price" as an alternative to a margin. The tutor's page shows, per
   subject, what an hour costs families, what the tutor gets and what the academy keeps.
   A price for one family's classroom is set on the same Rates tab, under Family prices
   (`POST /billing/:orgId/pricing/classrooms/:classroomId/overrides` with
   `kind: classroom_family_price`; the staff rates response carries each classroom's current
   and upcoming family price). It was API-only until 2026-12-18.

Before step 2, staff entered the tutor's rate as its USD equivalent; now they set the tutor's pay
currency instead.

### Step 2 — Tutor pay in the tutor's currency

1. **The tutor's pay currency.** Each tutor has a pay currency (LKR), defaulting to the billing
   currency, set from the first of a month (`tutor_pay_currencies`). Tutor rates (subject,
   tutor and classroom rates), rate bounds checks, earnings, the payroll export and payouts are
   in that currency. Families are still billed in the academy's currency (USD). The pay
   currency can only change while no family has the tutor booked: no active or paused class,
   no class withdrawn after the new currency would start, and no booking hold waiting. A
   booking reads the tutor's rate as of its quote, so every rate in a new currency would be too
   new for it and its lessons couldn't be charged. Staff end or move those classes first, or
   start the new currency in a month after the last withdrawal.
2. **A family price is required.** _Superseded by [ADR-027](027-margins-for-tutors-paid-in-another-currency.md): a margin now prices these tutors too._ A tutor paid in another currency is priced only with a family
   price (classroom, tutor, subject or academy). With a margin, what families pay would be LKR
   pay converted plus the margin, and would move with the exchange rate every month. Without a
   family price, or without a rate in the pay currency, the tutor can't be booked.
3. **The academy carries the exchange-rate risk.** The tutor is promised LKR 2,000, so it is
   the margin that moves with the rupee, not the tutor's pay.
4. **One locked rate per pay month, from the feed.** Each month has one LKR→USD rate
   (`tutor_pay_fx_rates`). The API runs no scheduler, so "the feed's rate on the 1st" is locked
   the first time a lesson in a started month is charged (feed, else the organization's manual
   rate). Staff can set their own rate before then; once a charge uses a rate, a database
   trigger refuses a new one for that month, and another refuses a charge that uses a replaced
   rate. Each lesson charge stores the tutor's pay in LKR (`tutor_pay_local_minor`), the rate
   row, and the USD equivalent in `tutor_pay_minor`, so price = pay + margin − discount holds
   in USD and discounts, offers, tax and the margin report are unchanged.
5. **Quotes estimate, charges rebase.** At booking the month's rate isn't known yet, so quotes
   use the month's locked rate if any, else the latest locked rate, else today's rate. When the
   lesson is charged, its pay moves to the month's locked rate: the LKR pay and the family price
   stay the same, and only the margin changes.
6. **Reports.** The margin report stays in USD at the stored rates. Tutor earnings, the payroll
   CSV and payouts show LKR, with the USD equivalent alongside for staff.

This is the "tutor's currency" half of option C in the multi-currency discovery (that plan calls
the ADR "ADR-012", a number since used). Families paying in their own currency stays out of
scope; Stripe Adaptive Pricing covers checkout.

## Alternatives considered

| Option                                                       | Why not now                                                                                                                                                     |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A margin per tutor instead of a family price                 | Gives $15 only at the tutor's current rate. Every rate change moves the family price again, and staff still work out the margin by hand.                        |
| Keep cost-plus and set a classroom margin after each booking | The first quote, which the family sees and locks, is wrong. Every rate change needs the margin redone.                                                          |
| A family price that ignores tutor pay (no margin at all)     | Discounts, offers, the margin report and tutor earnings all depend on the stored split. Dropping it would rewrite most of billing.                              |
| Full multi-currency now (option C: families pay in AUD etc.) | Families aren't asking to pay in other currencies, and Adaptive Pricing already offers local-currency checkout. Tutor-currency pay is the part that hurts.      |
| Pay tutors in USD and let them carry the exchange-rate risk  | That is today. It works, but tutors see their LKR pay move every month.                                                                                         |
| Lock the exchange rate per booking or per lesson             | Per booking drifts on long weekly enrollments. Per lesson makes payroll hard to check. Per pay month matches how tutors are paid and gives one rate per payout. |

## Consequences

### Positive

- Staff can set "this tutor's classes cost families $15" before any family books, and it holds
  from the first quote.
- Tutor rate changes no longer change family prices. They change only the margin.
- After step 2, tutors are paid a steady amount in their own currency.
- Staff see where a tutor costs more than the price (negative margin) before it happens.

### Negative / trade-offs

- Margin becomes the derived figure and varies by tutor and, after step 2, by exchange rate.
  Reports already show margin by tutor.
- Two ways to price (margin or family price) at each level. Screens must show which applies.
- Step 2 changes how tutor pay is stored and reported. It needs its own migration of earnings,
  payouts and the payroll export.

### Risks

- A family price set below a tutor's pay loses money on every lesson, unless the warnings are
  seen.
- After step 2, a sharp fall in the dollar against the rupee shrinks margins until staff raise
  family prices (with notice).
- Existing classrooms keep their locked quotes. A new family price reaches them only through
  dated classroom changes, so prices will be mixed for a while.

## Questions to brainstorm

**Step 1**

1. ~~Per hour or per lesson?~~ **Decided 2026-12-18: per hour**, scaled by lesson length.
2. ~~Warn or block a negative margin?~~ **Decided 2026-12-18: warn only.**
3. ~~Do introductory offers and the welcome saving stay percentages of the family price?~~
   **Decided 2026-12-18: automatic offers are capped at the margin.** Offers (the welcome
   saving, family and weekly-plan offers) are still worked out as a percentage of the lesson
   price (the family price where one applies), but only the margin left after hand-set
   discounts comes off, so an offer never makes a lesson a loss. A family price below the
   tutor's pay leaves no room for an offer. Introductory offers (a free first lesson or week)
   are not percentages and stay free. Hand-set discounts, such as a scholarship, can still go
   past the margin.
4. ~~Should tutors ever see the family price?~~ **Decided 2026-12-18: never.** The
   organization option `tutors_see_family_price` is removed; tutors' earnings never include the
   family price, and only staff reports show it.

**Step 2**

5. ~~Where does the month's rate come from?~~ **Decided 2026-12-18: the feed's rate, locked for
   the month** (see 4); staff can replace it until a lesson is charged.
6. ~~Should tutor sign-up ask for a pay currency and an expected rate?~~ **Decided 2026-12-18:
   yes**, approved (or changed) by staff with the tutor.
7. ~~Rate bounds per currency or converted?~~ **Decided 2026-12-18: per currency.** With no
   range in a currency, staff can still set rates in it, but tutors paid in it can't propose
   their own.

**Building step 2**

- **2a (built 2026-12-18):** pay currency per tutor, month rates, rates read in the pay
  currency, family price required, charges store LKR pay at the locked rate and rebase booking
  estimates, staff screens (the tutor's Rates tab and **Tutor pay exchange rates** under
  Payments → Billing rules). Late-cancel shares and covering-tutor pay are converted at the
  month's rate.
- **2b (built 2026-12-18):** tutor earnings, the payroll CSV, pay locks and payouts in the pay
  currency, with the USD equivalent beside them for staff; tutor-facing screens on web and
  mobile. Pay locks read the LKR pay from the locked charge, so they needed no new column;
  covering-tutor pay and late-cancel shares gained an LKR amount beside the USD one.
- **2c (built 2026-12-18):** tutor sign-up asks for a pay currency (defaulting to the tutor's
  country) and an expected hourly rate, on web and mobile. The answer is a pay request in
  `tutor_pay_requests`; asking again replaces one still waiting. Staff approve it under
  Billing → Tutor rates, at the amount and currency they agree with the tutor. Approval sets the
  pay currency from a month and an approved rate in each subject the tutor teaches (the hourly
  rate scaled to the subject's base lesson length). Staff can give a different hourly rate for
  some subjects, such as LKR 2,000 for elementary math and LKR 3,000 for middle school math;
  the others take the main rate. Staff can also decline it with a reason the
  tutor sees. Both are audited and notified. A family price is still set separately. An
  approval that changes the pay currency is refused while families have the tutor booked (see
  step 2, item 1); in the billing currency it goes ahead. Subjects the tutor adds later get no
  rate from the approval: staff set those rates themselves. The tutor sees where their request
  stands (waiting, approved at what and from when, or declined with the reason) on their Rates
  tab on web and mobile.

## References

- [Multi-currency discovery](../../plan/discovery-multi-currency-1.md) (options A–D)
- ADR-009 (tax and price breakdown), ADR-017 (introductory offers), ADR-018 (notice before
  price increases), ADR-023 (offer scopes), ADR-024 (offers)
- [Tutoring booking and billing](../operations/tutoring-booking-billing.md): rates, margins,
  discounts, tutor earnings, currency estimates
