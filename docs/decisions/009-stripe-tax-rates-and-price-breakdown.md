# ADR-009 — Stripe Tax Sets the Organization Tax Rate; the API Keeps Discounts and Shows Both on Stripe

**Date:** 2026-12-08
**Status:** Proposed

---

## Context

Tutoring prices are worked out per lesson in `apps/api` (REQ-014, REQ-017). Discounts are effective-dated rules scoped to the organization, a subject, a classroom or a family. They come out of the academy margin and never change tutor pay. Tax is an effective-dated rate in basis points, inclusive or exclusive, that staff enter. Each lesson's discounts and tax are stored on its price snapshot, charge and ledger entries, and Stripe only collects the money (ADR-008).

Organizations want tax handled by Stripe, so that their registrations and rates live in the Stripe Dashboard they already use. They also want Stripe's payment pages to show discounts and tax.

Constraints:

- The price resolver is synchronous and pure. It prices many slots per search and runs inside database transactions for holds, top-ups, charges and bills, so it cannot call Stripe for each lesson.
- Not every payment goes through Checkout. Autopay charges a saved card off-session, and pay-after bills are issued before anyone pays. Tax has to be known when a lesson is priced, not only after payment.
- Stripe coupons apply to a whole Checkout session. They cannot express subject, classroom or family scope, or come out of the margin rather than tutor pay.
- Families give no billing address today.

## Decision

1. **Stripe Tax calculates the rate; the API keeps working out tax per lesson.**
   - Staff choose **Use Stripe Tax** under Admin → Settings → Payments → Tax.
   - The API reads the organization's Stripe Tax settings on its connected account, and requires status `active` and a head office.
   - It runs one Stripe Tax calculation of a reference amount (10,000,000 minor units) sold at the head office, with the chosen tax behaviour. The registrations and default product tax code in the organization's Stripe Dashboard apply.
   - The combined rate (rounded to a basis point) and the tax names (such as "GST") are published as an effective-dated `tax_rate` setting with `tax_source = 'stripe'` and the calculation id. The rate is not published again when the one in effect already matches.
   - Every quote, charge, bill and ledger entry then works tax out exactly as for a rate staff entered.
2. **Discounts stay API rules.** The API still decides and records them. Stripe only displays them:
   - **Booking checkout:** the line says what the payment includes (each discount by label, the trial price, the tax and any credit applied). Totals are kept as `discount_minor`, `tax_minor`, `tax_label` and `credit_applied_minor` metadata on the session.
   - **Family payments:** one Checkout line per bill or lesson paid, when the lines add up to the total exactly.
   - Amounts never change, so payment verification against the recorded amount is unaffected.
3. The feature is behind the `enable-stripe-tax` flag, which is evaluated per organization and defaults to off. It also needs `enable-payment-providers` and an active Stripe provider.

## Alternatives considered

| Option                                                       | Why rejected                                                                                                                                                                                                                                           |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stripe Tax calculation per lesson at pricing time            | A network call inside every quote and database transaction; slot search would make hundreds of calls. Rate limits and outages would block booking.                                                                                                     |
| Checkout `automatic_tax`                                     | Tax would be known only after payment, so quotes, bills and the per-lesson ledger could not show it. Autopay and pay-after bills don't go through Checkout. The amount paid would differ from the amount recorded, which payment verification refuses. |
| Stripe TaxRate objects mirroring the API rate                | Stripe would still not calculate anything, and attaching tax rates to Checkout lines lets Stripe re-round tax on the session total, which may not match the ledger.                                                                                    |
| Stripe coupons or promotion codes as the source of discounts | They cannot express the scopes or the margin-only accounting, and are unknown before payment. A one-off coupon per Checkout to draw a discount line would clutter the organization's Dashboard with single-use coupons.                                |

## Consequences

### Positive

- Organizations manage tax registrations, rates and product tax codes in Stripe. A rate change in Stripe reaches every lesson priced from the chosen date, without engineering help.
- The ledger, bills and price snapshots are unchanged. A Stripe-sourced rate is an ordinary effective-dated setting, so existing classrooms pick it up from its date like any tax change.
- Families see discounts, tax and credit on Stripe's payment page, and staff see the totals as metadata in the Dashboard.

### Negative / trade-offs

- **One rate for all families, the head office's.** Families elsewhere (another state or country) are taxed at the head office rate. That is acceptable where tutoring is taxed where the academy is, but not where tax follows the customer. Per-family rates need family billing addresses first.
- **The rate is refreshed only when staff press the button.** If a jurisdiction changes its rate, Stripe's answer changes, but the published rate stays until staff fetch it again.
- **Stripe Tax reports do not see collections.** No Stripe Tax transactions are recorded yet, so Stripe's tax reports and filing exports do not include these payments. Organizations report from IconicEdu's billing documents.
- Stripe Tax is a paid Stripe product on the organization's account.

### Risks

- Stripe applies the account's default product tax code. If the organization leaves it as a general good, the rate may be wrong for tutoring. The settings screen tells staff to set the tax code in Stripe.
- Rounding: the rate is rounded to a basis point, and the per-lesson tax is rounded half up per line. Rates with finer precision (rare) lose it.

## Follow-ups

- Record a Stripe Tax transaction for each settled Stripe payment, and a reversal for each refund, so Stripe Tax reports include them.
- Collect family billing addresses and resolve per-family rates.
- Re-check the published rate on a schedule.

## References

- [ADR-008](008-organization-payment-providers.md)
- [Tutoring Booking and Billing](../operations/tutoring-booking-billing.md)
- `apps/api/src/modules/billing/stripe-tax-rate.service.ts`, `apps/api/src/modules/payments/stripe/stripe-tax-rate.ts`
- Migration `supabase/migrations/20261208040000_stripe_tax_rates.sql`
