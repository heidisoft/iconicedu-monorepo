# ADR-035 — One family pricing rule, families billed in their own currency, and the card fee on the bill

**Date:** 2026-12-24
**Status:** Accepted (phase 1 built 2026-12-24; phase 2 built 2026-12-24; phase 2b built 2026-12-25; phase 3a, 3a-2 and 3b built 2026-12-25; the phase 2 and 3 flags removed 2026-12-25, so card fees and family currencies are on for every organization; familiar prices in every currency and no "≈" estimates for families, 2026-12-25; open items closed and regional currencies built 2026-12-25; no "≈" estimates for anyone, and a parent's preferred currency starts the family's, 2026-12-25)

**Superseded in part (2026-12-26).** [ADR-040](040-admin-polish-no-extra-fees-and-org-add-ons.md) §6 removes the card fee: families pay exactly the amount due, and the provider's fee comes out of the academy's payout.

This supersedes:

- ADR-026 step 1, items 1, 3 and 6 (five levels, and the separate screens for family prices);
- ADR-027 §1 (the separate margin levels for a tutor);
- the "families pay in their own currency is out of scope" line in ADR-026 step 2.

ADR-026 and ADR-027 stay as the record of how lesson prices are split. ADR-009's tax rule is
unchanged, and so is ADR-018's notice rule.

---

## Context

**How it works today:** a tutor's Rates tab (**Admin → Users → [tutor] → Rates**) has six sections:

1. pay currency;
2. subject rates;
3. booking terms;
4. **Family prices** (all subjects, per subject, per classroom);
5. **Academy margin for this tutor** (all subjects, per subject);
6. classroom agreements.

Sections 4 and 5 both answer one question: what does a family pay for this tutor? But they look
like two settings that both apply. Staff have to know that the newer setting at the most specific
level wins (ADR-027 §1). The same choice appears again under **Settings → Subjects** and
**Payments → Academy margin**, each with its own wording.

**What the academy wants is simpler:**

- **The tutor sets their price in their own currency**, for example LKR 2,000 an hour. This
  already works (ADR-026 step 2).
- **Families pay by one of three methods:**
  1. **A fixed rate per currency**, for example $15, A$22 or LKR 4,500 an hour, whoever teaches.
  2. **Tutor rate plus a fixed amount per currency**, for example the tutor's rate plus $5 a
     lesson. The amount defaults to the academy's currency and can be set per subject.
  3. **Tutor rate plus a percentage**, set by the academy per subject, in the family's
     currency.
- Staff can switch any level from one method to another.
- **Families are billed in their own currency.** Today every family is billed in the academy's
  one currency and only sees an estimate in theirs (multi-currency discovery, option A). Since
  2026-12-25 families see no estimate at all, only their billing currency.
- **The card processing fee goes on the family's bill, with tax.** Today the academy absorbs it.
- **Families see only the final rate.** A quote, bill or receipt shows what an hour or a lesson
  costs, never how it was built. There is no "tutor fee" or "academy fee" line, and nothing tells
  a family what the tutor is paid.
- **Tutors never see family prices, margins or fees.** This was already decided (ADR-026,
  question 4) and stays true. The tutor-facing Rates and Earnings screens show only the tutor's
  own rate and pay.

**What already exists, and so isn't rebuilt:**

- **The three methods are the existing setting kinds** in `tutoring_pricing_settings`:
  - a family price (`*_family_price`) is method 1;
  - a fixed margin (`*_margin`, unit `fixed`) is method 2;
  - a percentage margin (`*_margin`, unit `percentage`) is method 3.
- **Within a level, the newer setting already wins.** So switching methods is already one
  effective-dated change.
- **Tutor pay** in the tutor's currency, monthly locked exchange rates, and charges that keep
  what the family pays fixed and let the margin absorb exchange movement (ADR-026 step 2,
  ADR-027 §2).
- **Family credit ledger accounts** are already per currency (`unique (org_id, family_id,
currency)`).
- **Processing-fee arithmetic** (`giftProcessingFeeMinor`, ADR-033).

## Decision

### 1. One family pricing rule, with three methods

A **family pricing rule** says how families are charged for an hour with a tutor. It is one
effective-dated setting with a **method** and its values:

| Method                        | Values                                                                               | Family pays per hour                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| **Fixed rate**                | An hourly price in the academy currency, and optionally one per family currency      | That price, in the family's currency                                       |
| **Tutor rate + fixed amount** | An amount per lesson in the academy currency, and optionally one per family currency | Tutor rate converted to the family's currency, plus the amount each lesson |
| **Tutor rate + percentage**   | A percentage                                                                         | Tutor rate converted to the family's currency, plus the percentage         |

Where a family currency has no amount of its own, the academy-currency amount is converted at
the quote's rate and rounded (§3.4). Staff are shown the converted figure, so they can pin a
"nice" amount for that currency instead.

**Levels, most specific first:**

1. **Tutor in one subject.** An optional override.
2. **Tutor, all subjects.** An optional override.
3. **Subject.**
4. **Academy.** Required before families can book.

The most specific level with a rule wins. A level has one rule at a time. Publishing a rule with
a different method replaces the old one from its start date. **Removing** a tutor override sends
that tutor back to the subject or academy rule.

**One family's classroom is no longer a pricing level.** New classroom family prices and margins
can't be created. Existing ones keep applying to their classrooms until they end, and the tutor's
Rates tab lists them read-only. A special price for one family is a family discount, which
already exists and comes out of the margin. Classroom _rates_ (what the tutor is paid for one
family) are tutor pay, not family pricing, and stay.

**Storage:** the rule is stored as the existing kinds, so the price resolver, quote locking,
offers, discounts, notice and reports keep working:

- fixed rate → `*_family_price`;
- tutor rate + amount → `*_margin` with unit `fixed`;
- tutor rate + percentage → `*_margin` with unit `percentage`.

Two things are added:

- a `currency` column on family-price and fixed-margin rows, for per-currency amounts (null means
  the academy currency);
- the API returns and accepts one `FamilyPricingRule` shape per level. The screens never see the
  underlying kinds.

### 2. Screens

- **Payments → Family pricing** (replaces Payments → Academy margin): the academy rule, the
  currencies families can pay in (§3.1), and each currency's rounding step.
- **Settings → Subjects:** each subject's rule, using the same control.
- **Tutor's Rates tab:** keeps pay currency, subject rates, booking terms and classroom
  agreements. The **Family prices** and **Academy margin for this tutor** sections become one
  card, **Family pricing for this tutor**. It shows the rule that applies ("Uses the Maths rule:
  tutor rate + 20%"), with **Override** for all subjects or one subject, using the same control.
- **Every rule control shows a worked example** using this tutor's or a typical rate, for
  example: "Tutor LKR 2,000/h → families pay $12.00 (USD), A$18.50 (AUD); the academy keeps
  about $5.33 an hour."
- **Tutor-facing screens** (Teaching → Rates, Earnings, on web and mobile) show only the tutor's
  rate and pay, as today. A test asserts that no family price, margin or fee field reaches a
  tutor's API response.
- **Family-facing screens show one final rate.** Booking, checkout, bills, statements, receipts
  and emails show the lesson's price: the rate per hour and the lesson total, in the family's
  currency. The pricing method is a staff setting and is never shown or named to families.
  - **Never shown to families:** the tutor's pay, the margin or "academy fee", the method
    ("tutor rate + 20%"), the exchange rate used, and rounding.
  - **Shown on their own lines, as today:** discounts and offers (ADR-009), tax, credit applied,
    and the card processing fee (§4). These are things the family is charged or saves, not parts
    of the tutor's price.
  - **Enforced by the API:** family-facing responses and Stripe Checkout line text carry no
    tutor pay, margin or exchange-rate field. A test asserts it, as for tutors.

### 3. Families are billed in their own currency

This is option C from the multi-currency discovery.

1. **Currencies.** Staff enable the currencies families may pay in
   (`org_billing_settings.enabled_currencies`, always including the academy currency). Each one
   must be a currency the academy's Stripe account can charge, preferably a settlement currency
   to avoid converting twice.
2. **A family's billing currency.** It is chosen at family sign-up from the enabled currencies,
   defaulting by the family's country, otherwise the academy currency. It can be changed only
   while the family has no active class, booking hold or unpaid bill. Credit in the old currency
   stays in its own ledger account and is used up there or refunded. It is never converted
   silently.
3. **Quotes.** A slot is priced in the family's currency:
   - the tutor's pay is converted from the tutor's currency;
   - the rule's amount or percentage is applied;
   - discounts and offers are applied;
   - the result is rounded, then tax is added.

   Exchange rates come from the existing monthly locked rates (`tutor_pay_fx_rates`), extended to
   any currency pair, with the same feed and manual fallback. As today, a booking locks its
   price.

4. **Rounding.** Family prices are rounded **up** to the currency's step. The step was first half
   a major unit, and only for family currencies; it is now a whole unit in every currency,
   including the academy's (see **Familiar prices** below). Staff can set a larger one, such as
   LKR 50. The rounding goes to the margin, never to tutor pay (as in ADR-027 §2).
5. **Charges.**
   - What the family pays stays as quoted, in their currency.
   - The tutor's pay stays fixed in the tutor's currency.
   - The margin, in the family's currency, absorbs exchange movement.
   - Each charge also stores the margin in the academy currency at the month's locked rate, for
     reports.
6. **Tax.** ADR-009's one organization rate applies to the family-currency amount. Tax is worked
   out and stored in the family's currency.
7. **Ledger, bills and payments.**
   - Bills, statements, receipts, autopay, credit and refunds are all in the family's currency,
     in that currency's ledger account.
   - Each lesson appears as one line at its final price (§2). The split into tutor pay and margin
     is stored for staff reports only.
   - Refunds always go back in the original charge's currency and amount.
   - Stripe charges in the family's currency. Adaptive Pricing is not used for these families.
8. **Reports.** Revenue and margin are totalled in the academy currency at the stored rates,
   with an exchange gain or loss column. Per-family figures show the family's currency.

### 4. The card processing fee goes on the family's bill, with tax

1. **Setting.** Under Payments, **Pass card fees to families**: off by default. When on, it has a
   rate and a fixed amount per enabled currency (for example 2.9% + $0.30), like the gift fee.
2. **When it applies.**
   - It is charged only on card payments: booking checkout, bill payments, autopay and credit
     top-ups.
   - It is not charged on bank transfers, manual payments, or lessons paid from existing credit.
   - The fee is worked out on the payment total, including its tax, with the gift formula
     `round(total × rate) + fixed`.
3. **On the bill.** It is a separate line, **Card processing fee**, with the organization's tax
   rate applied to it, and that tax shown on its own line. The family sees the fee and its tax
   before paying: in the checkout summary, on the bill, and in the autopay consent text.
4. **Accounting.**
   - The fee and its tax are their own ledger line kind, `card_fee`.
   - They are academy income that offsets the processor's charge. They are not margin, so the
     margin report, offers and tutor pay are untouched.
   - A full refund includes the fee unless staff untick it. Partial refunds leave the fee.
5. **Where surcharging is restricted.** Some jurisdictions forbid card surcharges, or cap them at
   cost; consumer cards in the EU and UK are examples. The setting carries a notice to check
   local rules, and the fee can't exceed what staff enter as the processor's rate. Turning it on
   is the organization's decision. Legal review is the organization's responsibility, not the
   product's.

### 5. Order of work

Each phase ships on its own:

1. **One rule:**
   - the `FamilyPricingRule` API over the existing kinds;
   - the new screens: Family pricing, Subjects, and the tutor's override card;
   - classroom pricing made read-only;
   - a migration that keeps every current setting, showing a level's newer setting as its rule.

   Everything stays in the academy currency.

2. **Card fee:** setting, checkout, bill and autopay lines, ledger kind, refunds, notices.
3. **Family currencies:** enabled currencies, family billing currency, conversion and rounding in
   quotes, per-currency amounts in rules, ledger, Stripe, statements and reports.

**Phase 1 as built (2026-12-24):**

- `FamilyPricingRule` shapes and helpers live in `packages/shared-types` (`family-pricing.ts`).
  The staff rates response adds `familyPricing` for the tutor and each subject.
- `POST .../pricing/family-pricing` (academy or subject) and
  `POST .../pricing/tutors/:tutorProfileId/family-pricing` take a `method` and map it to the
  existing kinds. `none` removes a tutor override and is refused at subject and academy level.
- Classroom overrides refuse new margins and family prices above 0. Ending an existing price
  with 0 still works.
- No data migration was needed: storage is unchanged, and the API already reads a level's
  newer setting as its rule.
- The fixed amount is per lesson, as the existing fixed margin always was.
- The per-currency `currency` column waits for phase 3.

Tutoring billing isn't live in production yet, so phase 1 ships without a flag (the standing
exemption for tutoring billing). Phases 2 and 3 move money in new ways, so each goes behind its
own default-off flag: `enable-family-card-fee` and `enable-family-currencies`. Both flags were
removed on 2026-12-25, before any organization was live (see **Flags removed** below).

**Phase 2 as built (2026-12-24), behind `enable-family-card-fee`:**

- **Setting.** `family_card_fee_settings` holds a dated row per currency: on or off, a rate in
  basis points (at most 10%) and a fixed amount. Staff publish it from Settings → Payments →
  **Card fees** (`POST .../pricing/card-fee`, audited as `billing.card_fee_published`). The page
  and the route exist only while the flag is on. The flag is evaluated per organization, with
  distinct id `org:<orgId>`.
- **Scope.** It applies to every card payment:
  - booking checkout;
  - bill payments;
  - credit top-ups;
  - tutor-proposal payments;
  - autopay;
  - auto-reload.

  Manual and external payments never carry the fee.

- **Formula and tax.** The fee is `round(amount × rate) + fixed`, where the amount is the
  payment's total with its tax. The fee is always taxed at the organization's `tax_rate`
  setting, with no per-organization switch. Where prices include tax, the fee includes its tax
  too, and the tax is split out of it.
- **Where the fee lives.**
  - The fee and its tax are stored on the payment (`family_payments` and
    `booking_checkout_attempts`, as `card_fee_minor` and `card_fee_tax_minor`).
  - **They never enter the credit ledger.** This is not the `card_fee` ledger kind §4.4
    proposed: the ledger's buckets are database-enforced, and credit must equal what the
    family bought. Settlement, offers, margin and tutor pay read only `amount_minor`.
  - The fee is fixed when the payment or checkout attempt is created. A fee change changes
    the quote version, so an open page with the old fee is never reused.
- **What families see.**
  - Stripe Checkout shows **Card processing fee** and **<tax name> on card processing fee**
    as their own lines.
  - The Billing page, Add credit, Automatic payments and booking review name the fee and the
    total before payment.
  - The autopay consent text mentions the fee.
  - The receipt and payment-failed notices give the charged total.
- **Verification and reconciliation** compare Stripe's amount with
  `amount + fee + fee tax`. Refunds compare the portion plus `card_fee_refund_minor`.
- **Refunds.** A refund portion that returns everything a card payment bought also returns
  that payment's fee and tax, unless staff untick **Return the card fee** (`include_card_fee`).
  Partial refunds keep the fee. (Phase 2b makes this cumulative; see below.)
- **Not built.** Bills are issued before anyone knows how the family will pay, so the fee is on
  the payment, never a line on the bill document.

Questions 2 and 5 below were decided for phase 2. Top-ups carry the fee like every other card
payment, and the fee is always taxed.

**Phase 2b: closing phase 2's gaps (before phase 3), still behind `enable-family-card-fee`:**

1. **Mobile names the fee.** Mobile already charges the fee, and Stripe's page shows it, but
   the app's own screens don't name it. The mobile Billing, Add credit, Automatic payments and
   booking review screens show the same sentence as web, from the same API fields:
   - `cardFees` on the billing summary;
   - `cardFee` on the booking hold;
   - `cardFeeMinor` and `cardFeeTaxMinor` on payments.

   Mobile gets no new endpoints and no fee math of its own.

2. **Refunds in parts return the fee.** As built, a fee comes back only when one portion
   refunds everything its payment bought. Refunding a payment in two parts therefore keeps the
   fee forever. The rule becomes cumulative:
   - The portion that brings a payment's refunded amount up to its full `amount_minor` also
     returns the fee and its tax. Earlier, smaller portions keep the fee, as now.
   - Staff can still untick **Return the card fee** on that last portion.
   - A fee is returned at most once per payment: what earlier portions already returned is
     subtracted.
   - Refunds already sent are not changed.

**Phase 2b as built (2026-12-25):**

- The fee sentences moved to `packages/shared-types` (`cardFeeSentence`,
  `cardFeeChargedTodayLabel`), so web and mobile word the fee the same way.
- Mobile's `CardFeeNote` shows the fee in these places:
  - "Owed now", before **Pay** for all due;
  - **Pay the items from your notice**;
  - Add credit, for the chosen amount;
  - Auto-reload ("Each reload");
  - Autopay ("Each automatic charge");
  - the booking charge line.
- `cardFeeRefundFor` takes what earlier portions refunded from the same purchase posting,
  summed from `credit_refund_portions`. The portion that reaches the payment's `amount_minor`
  returns the fee, minus what earlier portions already returned.
- No migration was needed.

**Phase 3a as built (2026-12-25), behind `enable-family-currencies`:**

- **Settings.** Enabled currencies live in their own dated table, `family_currency_settings`
  (currency, on or off, an optional rounding step), not in `org_billing_settings.enabled_currencies`
  as §3.1 proposed. Every change is a new row, so the history is kept, as for the card fee.
  Staff publish from Settings → Payments → **Currencies**
  (`POST .../pricing/family-currencies`, audited as `billing.family_currencies_published`). The
  academy currency is always enabled; since 2026-12-25 staff may publish only its step.
- **Rounding (question 4).** The default step was half a major unit; it is now a whole unit
  (see **Familiar prices**). A built-in table gives
  larger steps (`FAMILY_PRICE_ROUNDING_MAJOR` in shared-types: LKR 50, INR 10, JPY 50, and
  others), and staff can override the step per currency. Margin-priced lessons round **up** and
  the margin takes the rounding. The step replaces ADR-027's FX rounding step for these quotes.
- **A family's currency.** `family_billing_currencies` keeps a dated row per change, with who
  made it (`guardian` or `staff`) and, for staff, a reason. Without a row a family uses the
  academy currency. Since 2026-12-25 a family with no row and no billing history defaults from
  its guardian's country when that currency is enabled (see **Open items closed**).
- **Changing it (question 3).** A guardian can change it only while the family has no active
  class, booking hold or unpaid bill (`currency_change_blocked`, with the reasons). Staff with
  `billing.operate` can change it at any time, with a reason (audited as
  `billing.family_currency_changed`). New bookings are then priced in the new currency.
  **Classes already booked keep billing in the currency they were booked in** (the hold's
  currency), and their credit stays in that currency's account. Phase 3a-2 (below) moves
  them too.
- **Amounts in rules.** A rule set in the family's currency wins. Otherwise fixed amounts,
  family prices and fixed discounts set in the academy currency are converted at the lesson
  month's locked rate (pair: family currency → academy currency in `tutor_pay_fx_rates`), and a
  converted family price is rounded up. Percentages and tax carry over. A quote that needs a
  rate nobody can supply fails rather than guessing. Phase 3b (below) lets staff set the
  academy rule per currency.
- **Charges.** Each lesson charge in a family currency also stores `academy_currency`,
  `margin_academy_minor` and `academy_fx_rate_id`. A rate used by a charge can't be replaced.
  The quote snapshot records the rate only when one was used, so existing quote versions are
  unchanged.
- **Ledger and Stripe.** Family billing accounts were already per currency. Checkout, bills,
  credit, autopay and refunds follow the account's currency, so no ledger change was needed. Adaptive
  Pricing is turned off for a checkout in any currency other than the academy's.
- **Classroom rate change notices** price an enrollment billed in another currency the way its
  charges are, so the notice and the bill agree.
- **Not changed.** Late-cancel shares, tutor earnings and the staff pricing preview stay in the
  academy currency. (Phase 3a-2 corrects the first two; see below.)

**Phase 3a-2 as built (2026-12-25), behind `enable-family-currencies`:**

- **A staff change moves booked classes.** When staff move a family to another currency, every
  class the family pays for that day (active or paused) gets a dated enrollment change of the
  new kind `billing_currency`, from today in its billing timezone. It goes through the same
  path as other classroom changes: a preview, audit, a family notice, and an operation key per
  class (`family-currency:<row id>:<enrollment id>`). The family's currency row and every class
  change are one transaction. If any class can't be priced in the new currency (`no_rate`),
  nothing changes. Guardians are still blocked while a class is active.
- **Lessons before the date** keep their currency, price and charges. **Lessons from the date**
  are priced again from the settings in force at the change, for the current tutor and subject,
  because the booking quote is in the old currency. They are charged to the new currency's
  account. Lessons already evaluated from the date are evaluated again, so their charge moves
  account, like a billing-family change.
- **Credit.** Credit reserved for lessons from the date is released in the old currency's
  account, where it stays available or can be refunded. It is never converted.
- **Where the currency lives.**
  - `tutoring_enrollment_changes.currency` holds the change.
  - `tutoring_enrollments.billing_currency` holds the class's currency now. It starts as the
    hold's (set on insert, backfilled for existing classes), and a trigger accepts a new value
    only when it matches the class's latest `billing_currency` change.
  - Charges, upcoming lessons, late-cancel shares, cover-up pay, earnings forecasts and
    rate-change notices read each lesson's currency from its date (`enrollmentTermsOn`).
  - Readers that look forward read `billing_currency`: statements, the classroom summary,
    auto-reload's weekly cost, past-due, join coverage, payment option switches, legacy payment
    matching and tutor proposals.
  - Monthly bills also run for an account the class left, while it has charges from the last
    62 days there.
- **Prices shown for a moved class.** The family's classroom summary and auto-reload's weekly
  cost use the re-quoted price stored on the change's preview, not the old quote.
- **Two corrections to phase 3a:**
  - A tutor with no pay currency of their own is paid in the academy currency, also for a
    family billed in another one. Before, they defaulted to the billing currency, so a
    family-currency lesson ignored the tutor's academy-currency rate.
  - A rate-change notice gives its amounts in the family's billing currency, not the pricing
    row's.

**Phase 3b as built (2026-12-25), behind `enable-family-currencies`:**

- **Exchange gain or loss.** For a lesson charged in a family currency, it is the family price
  converted at the month's locked rate minus the same price converted at the quote's rate
  (the rate in the charge's `pricing.academyFx`), in the academy currency. It is zero when the
  two rates match or the quote used no rate. The margin in the academy currency is the stored
  `margin_academy_minor`; it is not recomputed.
- **Revenue and margin report** (`revenue_margin` CSV). Each row also gives the academy
  currency, the family price and margin in it, and the exchange gain or loss. A final
  **Total** row sums those academy-currency columns. A charge in a family currency whose month
  has no locked rate yet has empty academy columns and is counted in the total's label
  ("Total (N not yet converted)").
- **Billing overview.** While the flag is on and the month has lessons in a family currency, a
  card shows the month's lessons in the academy currency: what families paid, the academy
  margin and the exchange gain or loss, with the count not yet converted. Months where every
  lesson is in the academy currency show no card.
- **Family pricing per currency.** Settings → Payments → Rates has a **Pricing currency**
  picker: the academy currency and every enabled family currency. A rule published in a family
  currency prices that currency's families. Within a level the newer rule wins, so a later
  academy-currency rule applies to them again, converted; the screen says so.
- **The API checks the currency of every family price and margin.** The academy currency is
  always accepted. Another currency is accepted only while it is enabled for families;
  otherwise the publish is refused (400).
- **Subject rules and tutor overrides per currency.** The subject page and the tutor's
  **Family pricing for this tutor** section have the same picker. Staff see the tutor's
  overrides in each enabled family currency (`familyPricingInCurrencies` on the staff tutor
  rates response). The worked example of the hourly split is shown only in the academy
  currency, because the tutor's pay is not in the family currency. The pricing reader already
  merged family-currency rows at every level, so no pricing change was needed.

**Flags removed (2026-12-25):** tutoring billing still had no live organization, so
`enable-family-card-fee` and `enable-family-currencies` were removed rather than rolled out.
What stays off is now configuration, not a flag:

- **No card fee** until staff publish one under Card fees. Without a setting, no payment
  carries a fee.
- **One currency** until staff enable another under Currencies. With only the academy
  currency enabled, the family's and the staff currency card hide themselves, and every family
  is billed in it.

The code paths that existed only for a flag that was off went too: the flag checks in the API
and the refusals they caused, the hidden menu entries and pages, and the
`familyBillingCurrency` argument that forced the academy currency.

**Familiar prices (2026-12-25):** families should never see a conversion, and every price
they see should be a familiar number: $12 or $15, not $11.54. The academy sets prices in each
currency; converting stays only as the fallback where it hasn't.

- **Every currency rounds.** `defaultFamilyRoundingStepMinor` is now a whole major unit ($1,
  A$1) unless `FAMILY_PRICE_ROUNDING_MAJOR` gives a larger step (LKR 50, JPY 50 and the rest).
  `familyPricingFor` returns the step for the academy currency too, and the quote rounds every
  lesson up to it: margin-priced lessons, converted prices and family prices alike ($50 an hour
  for 50 minutes is $42, not $41.67). The margin takes the rounding; tutor pay never changes.
  ADR-027's FX step, used when no step is given, is the same whole-unit default. A free lesson
  stays free.
- **Staff can change the academy currency's step**, under Currencies, but can't turn the
  currency off. The publish refuses only `enabled: false` for it.
- **Booked lessons keep their price.** Quotes are locked, so only new quotes round.
- **Discounts and tax still apply to the rounded price** and may give cents, such as 10% off
  $42.
- **A shortened lesson rounds the same way.** The quote's snapshot keeps `roundingStepMinor`,
  and a lesson charged for fewer minutes is repriced with it. Quotes saved before the step was
  kept are repriced exactly, as booked.
- **No "≈" estimates for families.** The billing and booking screens no longer show them.
  Since a later change the same day nobody sees one: see "No estimates at all" below.

**Open items closed (2026-12-25):**

- **The old tutor endpoints are gone.** `POST .../pricing/tutors/:tutorProfileId/family-prices`
  and `.../margins`, their payload types, and the tutor-level `familyPrice` and `margin` fields
  on the staff rates response were removed. Only the web admin ever called them, and it
  deploys with the API, so no older client depends on them. `publishTutorFamilyPricing` keeps
  the two writers as private helpers. A classroom's read-only `familyPrice` stays.
- **A new family's currency defaults from its guardian's country.** `resolveFamilyCurrency`
  answers in order: the newest stored choice; else the currency the family first had a
  billing account or booking hold in, so a family that has paid or booked never moves on its
  own; else its first guardian's preferred currency, or failing that their country's
  currency (`currencyForCountry`), when the academy has enabled it, recorded once as a
  `guardian` row for a preference (their own choice) or a `country` row (migration
  `20261229120000_family_currency_country_default`); else the academy currency. It is set
  at sign-up, when adding the first child or inviting one by email creates the family
  (`trySetFamilyCurrencyAtSignUp`);
  a failure there doesn't stop sign-up, and the family's first read tries again. A guardian
  can still change it while nothing is booked or owed, and staff at any time.
- **Question 1 (classroom prices)** is decided as built in phase 1: existing classroom prices
  finish out, new ones can't be set, and a fixed price for one family is a family discount.

**Currency choice and regional prices (2026-12-25):**

- **Accepted: discounts and tax can add cents.** A price is rounded before percentage discounts
  and tax apply, so 10% off $42 is $37.80. Rounding again after them would change what the
  discount or the tax authority expects.
- **Accepted: the currency is set once, then it is the family's choice.** The country only
  suggests the first currency. After that the billing currency and the guardian's country are
  separate: a guardian changes the currency on Billing (web or mobile) while nothing is
  booked, waiting for payment or unpaid, and staff can change it at any time. Changing the
  country in the profile doesn't move it. Expatriate families, and relatives paying from
  another country, are normal cases.
- **Is choosing a currency a way to pay less?** Only if prices in a currency are lower than the
  academy price at the month's rate:
  - **Converted prices give nothing.** A price the academy hasn't set in a currency is the
    academy price converted at the month's locked rate and rounded **up**. A family paying
    with a card in another currency also pays its bank's exchange fee. Choosing another
    currency then costs the same or more.
  - **Regional prices do.** If staff set lower prices in a currency for local purchasing power
    (LKR prices below the USD price converted), a family elsewhere could choose LKR and pay
    less. The family pays what staff set, so this is a pricing choice, not a billing error.
- **No location checks for now.** The profile country is self-declared. IP location is wrong
  for VPN users, travellers and families abroad, and blocks real customers. Neither proves
  where a family lives. The strongest signal the platform can get is the paying card's issuing
  country (`payment_method.card.country` from Stripe), which isn't read or stored today.
- **Regional currencies (built 2026-12-25).** Staff mark a currency as having **Regional
  prices** under Currencies (`family_currency_settings.regional`, migration
  `20261229130000_regional_family_currencies`; the academy currency can't be regional, and
  publishing without `regional` keeps the current value).
  - **Card country.** A saved card keeps the issuing country Stripe reports
    (`family_payment_methods.card_country`, from `payment_method.card.country`).
  - **The guardian gate.** A guardian can choose a regional currency only when one of the
    family's saved cards, in any currency, was issued in a country using it
    (`currencyForCountry`: LK → LKR, DE → EUR). Otherwise the change is refused
    (`currency_needs_matching_card`), and Billing on web and mobile says to save such a card or
    ask the academy (`cardRequired` on the family's currency). Staff can still move a family,
    with a reason, as before.
  - **No country default.** The sign-up and first-read default never picks a regional
    currency, because a self-declared country would unlock it.
  - **Families to review.** The staff Currencies section lists families billed outside the
    academy currency when neither their first guardian's country nor any saved card uses that
    currency, regional currencies first. It is for review; nothing is blocked.
  - **Cards saved before this** have no country, so they don't count until the family saves a
    card again.

**No estimates at all (2026-12-25):**

- Tutors no longer see "≈" estimates of their pay either. A converted amount beside the real
  one confused more than it helped: pay is in the tutor's pay currency, and families see only
  their billing currency. The web `CurrencyEstimate` components are gone.
- **The preferred currency is a parent's.** `profiles.preferred_currency` is now the parent's
  preferred billing currency: it starts the family's currency (above), and only parents (and
  staff editing a parent) see the picker, labelled **Preferred currency**, with the academy's
  currency as the default. A regional preference never applies on its own. Changing it later
  doesn't move a family that already has a currency; the Billing page does that.
- Exchange rates are still used: to turn a tutor's pay into the billing currency (ADR-026)
  and to start a family price staff haven't set. `GET /fx/rates/:base`, which only the
  estimates called, has no caller left.

## Alternatives considered

| Option                                                                     | Why rejected                                                                                                                                                    |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep "family price" and "margin" as separate sections, with clearer labels | The two still look like settings that both apply. Staff would still need to know the "newer wins" rule.                                                         |
| New tables for the rule                                                    | The existing kinds already express all three methods and their precedence. Replacing them would rewrite quoting, locking and reports for no change in behavior. |
| Price lists per currency only, with no conversion (discovery option B)     | Methods 2 and 3 depend on the tutor's rate, so conversion is needed anyway. Fixed rates do get per-currency amounts.                                            |
| Stripe Adaptive Pricing instead of real family currencies (option D)       | It covers Checkout only. Autopay, bills, credit, receipts and refunds stay in the academy currency, and families pay Stripe's conversion fee on every payment.  |
| Keep classroom-level family prices                                         | It is a fifth level that staff rarely need. A family discount does the same job and already comes out of the margin.                                            |
| Absorb the card fee in the rule (raise prices instead)                     | Families paying by bank transfer would subsidise card payers, and the academy can't show what the fee is.                                                       |
| A per-lesson card fee                                                      | The processor charges per payment, not per lesson, and a per-lesson fee would round differently from what is actually charged.                                  |

## Consequences

### Positive

- One question, "how are families charged?", has one answer at each level, in one control,
  everywhere.
- The tutor's Rates tab is about the tutor: pay, subjects, terms and agreements, plus one small
  override card.
- Families see one final rate, and never what the tutor is paid or the academy keeps.
- Families see and pay one exact price in their own currency: in quotes, bills, receipts and
  refunds.
- Card fees are visible and recovered, without changing lesson prices for families who pay
  another way.

### Negative / trade-offs

- **Two families booking the same tutor** in different currencies, or in different months, pay
  different amounts. That is already true across months (ADR-027).
- **More currencies mean more ledger accounts**, statements and report conversions.
- **Classroom-level family prices stop.** Existing ones finish out; new deals use family
  discounts.
- **The card fee adds a line**, and some families may see it as a surcharge.

### Risks

- **Margin squeeze:** a weak academy currency against tutor currencies can wipe out the margin on
  locked bookings. A minimum-margin warning on the rule screens and in the margin report flags
  it.
- **Double conversion** (family currency → Stripe settlement → academy currency → tutor payout)
  costs fees at each step. Enabling only settlement currencies limits it.
- **Card surcharging** is illegal or capped in some places. It is off by default and comes with
  the notice in §4.5.
- **Regional price arbitrage:** a family choosing a currency with lower prices than the academy
  price converted pays less. It exists only when staff set such prices; marking the currency
  as regional adds the card-country check (see **Currency choice and regional prices**).
- **Migration:** a level holding both a family price and a margin shows only the newer one as its
  rule, exactly as pricing works today. The migration reports every such level so staff can
  confirm it.

## Questions to decide before building

1. **Classroom prices** (decided in phase 1: existing ones finish out, then family discounts): is "finish out existing ones, then use family discounts" acceptable, or
   do some families need a fixed price that isn't a discount?
2. **Card fee scope** (decided in phase 2: every card payment, top-ups included): should top-ups for future lessons carry the fee, or only bills and booking
   checkout?
3. **Family currency change** (decided in phase 3a: guardians are blocked, staff can force it): is "no active class, hold or unpaid bill" strict enough, or should
   staff be able to move a family and refund or transfer the old credit?
4. **Rounding steps** (decided in phase 3a: a built-in table, overridable; since 2026-12-25 a whole unit by default, in every currency): half a major unit by default. Which currencies need a larger step (LKR, INR,
   JPY)?
5. **Tax on the card fee** (decided in phase 2: always taxed, no switch): this ADR taxes it, as the academy asked. In some places card fees
   are exempt. Should there be a per-organization "tax the card fee" switch, defaulting on?

## References

- [ADR-009 — Stripe Tax and the price breakdown](009-stripe-tax-rates-and-price-breakdown.md)
- [ADR-018 — Notice before class price increases](018-notice-before-class-price-increases.md)
- [ADR-026 — Family price separate from tutor pay](026-family-price-separate-from-tutor-pay.md)
- [ADR-027 — Margins for tutors paid in another currency](027-margins-for-tutors-paid-in-another-currency.md)
- [ADR-033 — Gifts to tutors through the academy](033-gifts-to-tutors-through-the-academy.md) (fee formula)
- [Multi-currency discovery](../../plan/discovery-multi-currency-1.md) (options A–D)
- [Tutoring booking and billing](../operations/tutoring-booking-billing.md)
