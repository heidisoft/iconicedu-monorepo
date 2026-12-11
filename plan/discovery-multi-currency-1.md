# Discovery: multiple currencies

Status: option A built for orgs with billing or teaching on (profile preferred
currency, cached daily rates, "≈" estimates, optional Stripe Adaptive Pricing).
Staff can set manual rates for when the feed is unavailable. Mobile estimates are not built yet · 2026-12-10

## The ask

- Every person has a default currency on their profile.
- Tutors set their rate in their own currency.
- Parents pay in their own currency, and see what they owe in it before they book.
- The organization has a default currency, and staff can allow others.

## Where we are today

Each money record already stores its own currency, but every price is worked out
in a single currency: the organization's.

| Area                                                                    | What it does now                                                                                                                                                | Multi-currency ready?                                                                                                     |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Org billing settings (`org_billing_settings`)                           | One `currency`, effective-dated. Every quote reads the latest one.                                                                                              | No. One currency at a time.                                                                                               |
| Rates and margins (`tutoring_pricing_settings`, `tutoring_rate_bounds`) | Keyed by `(org_id, currency, …)`.                                                                                                                               | Schema yes. `BillingPricingService.readTutorPricing` falls back to the org currency, and booking passes the org currency. |
| Booking holds, checkout attempts, lesson charges                        | Carry `currency` from `settings.currency` (`booking-holds.service.ts`, `classroom-activation.service.ts`, `booking-slots.service.ts`).                          | No. Always the org currency.                                                                                              |
| Family accounts (`family_billing_accounts`)                             | `unique (org_id, family_id, currency)`. Ledger lines, payments, documents, refunds, auto-reload and saved cards all reference `(org_id, account_id, currency)`. | **Yes.** A family can already hold one account per currency. Credit never mixes currencies.                               |
| Tutor earnings and payouts (`lesson_cover_ups`, `tutor_payouts`)        | In the lesson's currency.                                                                                                                                       | Partly. Earnings follow the family's charge currency, not the tutor's.                                                    |
| Profiles                                                                | Have `country_code`, `timezone` and `locale`. No currency.                                                                                                      | No.                                                                                                                       |
| Exchange rates                                                          | None anywhere.                                                                                                                                                  | No.                                                                                                                       |
| Minor units                                                             | `money()` in `stripe-connect.gateway.ts` divides by 100. Fixed margins and discounts are in `minorUnits`.                                                       | No. Wrong for zero-decimal (JPY, KRW) and three-decimal (KWD, BHD) currencies.                                            |

The ledger design is the strong part. Because accounts are per currency, adding
currencies never means converting a balance. The gaps are pricing (one currency
in, one currency out), the missing FX rates, and the assumption of two decimal
places.

## The core problem: three currencies in one price

A lesson price today is `tutor rate + organization margin − discounts + tax`, all
in one currency. With the ask:

```
tutor rate (tutor's currency, e.g. LKR)
  → convert → organization currency (e.g. USD): add margin, discounts
  → convert → family currency (e.g. AUD): add tax, charge, credit, refund
```

Whenever a conversion happens, someone carries the exchange-rate risk between
booking and payment, and between payment and paying the tutor. Each design
below makes that choice. Option A avoids it by never converting a real amount;
it only converts for display.

## Options

### A. One currency per organization, with estimates (recommended now)

Every price, charge, credit balance, refund and tutor payout stays in the
organization's single billing currency, as today. Each person has a preferred
currency used only for display:

- **Families** see the real price in the org currency plus an estimate in their
  own, for example "USD 45.00 (≈ AUD 68.40)", from a daily exchange rate.
- **Tutors** set and are paid their rate in the org currency, and see an
  estimate of their earnings in their own currency.
- **Optionally**, Stripe Checkout's Adaptive Pricing (option D) charges parents
  in their local currency. Stripe's conversion fee is paid by the customer, and
  the org still receives its own currency.

- **For:**
  - No exchange-rate locking, no FX gain or loss on margins, and no converted
    reports.
  - No change to the ledger, payments, tax or refunds.
  - Low risk to build: a profile field, a daily rate table and display changes.
- **Against:**
  - Tutors abroad carry the exchange-rate risk: their rate is fixed in the org
    currency.
  - Without Adaptive Pricing, a parent's bank converts the charge, so the final
    amount can differ slightly from the estimate. With it, the parent pays
    Stripe's 2–4% fee.
  - An org can't price some classes in one currency and some in another. Two
    orgs can.
- **Partly meets the ask:** profile currency and "know what I owe in my
  currency" are met, as an estimate. "Tutors set rates in their currency" and
  "parents pay in their currency" are not, unless Adaptive Pricing covers the
  paying part at checkout.
- **Keeps the door open:** every money record already stores a currency, and
  family accounts are per currency, so option C can be added later without
  undoing anything.

### B. Price lists per currency, no conversion

Staff enable currencies, and every rate, margin and discount is set separately
in each one. A family books in its currency and sees that currency's price list.

- **For:** no FX rates and no FX risk. The pricing tables already key by
  currency, so this is mostly wiring the family's currency into quoting.
- **Against:** a tutor would have to set a rate in every currency, and the rates
  drift apart as exchange rates move. Margins and discounts multiply by the
  number of currencies.
- **Fits:** a few fixed regional price lists (for example "USD for the US, LKR
  for Sri Lanka").

### C. Convert at quote time, lock the rate on the booking (full multi-currency, later)

- Tutors set a rate once, in their own currency.
- At quote time the API converts the rate into the org currency, applies the
  margin and discounts there, and converts the result into the family's
  currency.
- The FX rates used are stored on the booking hold (`fx_rate`, `fx_source`,
  `fx_as_of`).
- The family is charged and credited in its own currency, in its own ledger
  account, which already works.
- The tutor's earning is stored in the tutor's currency at the tutor's own rate,
  so tutors carry no FX risk. The organization's margin absorbs the movement.

- **For:** matches every part of the ask. Families see one exact price in their
  currency before paying. Tutor pay is predictable.
- **Against:** needs an FX rate source, a rule for when a rate is locked, margin
  protection, and reports converted back to the org currency. It changes how
  money moves, so it needs an ADR and careful rollout.

### D. Stripe presents local currency at checkout

Turn on Stripe Checkout's Adaptive Pricing. Stripe shows and charges the parent's
local currency; the org still receives its own currency. This pairs with A rather
than replacing it.

- **For:** almost no code. Stripe sets the rate, and the 2–4% conversion fee is
  paid by the customer, not the org.
- **Against:**
  - It covers only Stripe Checkout. Off-session card charges (auto-reload,
    pay-later), credit balances, statements and manual payments stay in the org
    currency.
  - Receipts and refunds stay in the org currency.
  - Adaptive Pricing isn't available with Elements and Payment Intents, and the
    price currency must be one of the account's settlement currencies.

Sources: [Adaptive Pricing](https://docs.stripe.com/payments/currencies/localize-prices/adaptive-pricing),
[Adaptive Pricing help](https://support.stripe.com/questions/adaptive-pricing),
[Adaptive Pricing with Connect](https://docs.stripe.com/connect/currencies/adaptive-pricing).

## Recommendation: A now, C only when demand shows up

### Now: one currency per organization, with estimates

Behind one feature flag:

1. **Preferred currency on profiles.** Add `profiles.preferred_currency`,
   defaulted from `country_code` and editable in profile settings. Only used for
   display.
2. **Daily exchange rates.** Add an `fx_rates` table (base, quote, rate, source,
   as_of), filled by a daily job from a free or cheap feed. Estimates only, so
   no locking or fees.
3. **Estimates in the UI.** Show "≈ AUD 68.40" next to org-currency amounts where
   people decide or check money:
   - **Families:** booking, checkout, statements and credit top-ups.
   - **Tutors:** rates and earnings.
   - Always labelled as an estimate with the rate's date. Never stored on a
     charge.
4. **Minor-unit helper.** Replace `amount / 100` and `toFixed(2)` with one ISO
   4217 helper, used by pricing, Stripe and display. This is needed for
   estimates in currencies like JPY or KWD, and before any org uses one as its
   billing currency.
5. **Optional: Adaptive Pricing** for Stripe Checkout (option D), as an org
   setting.

### Later: full multi-currency (option C), in phases

Revisit when a real share of families or tutors pay or are paid outside the org
currency, or when tutors push back on carrying the exchange-rate risk.

1. Staff enable extra currencies (`org_billing_settings.enabled_currencies`).
2. Tutor rates in the tutor's currency, checked against rate bounds after
   conversion. Earnings are recorded in the tutor's currency.
3. Families pay in their currency: holds, checkout, charges, credit and refunds
   use that currency's ledger account, which already exists.
4. Reports total in the org currency at the stored booking rates, with FX gain
   or loss on margins.

This needs ADR-012 (multi-currency pricing and FX locking), superseding parts of
ADR-009 for price calculation.

## Questions to decide now

1. **Which currency for each org?** If most tutors are in one country and most
   families in another, pick the side you'd rather protect from rate changes.
2. **Where do estimates show?** Booking and checkout at least. Statements,
   receipts and tutor earnings too?
3. **Rate feed for estimates.** A free feed (such as the ECB) is enough for
   estimates. Do we need currencies it doesn't cover (for example LKR)? If so, a
   commercial feed.
4. **Turn on Adaptive Pricing?** Parents are charged in their currency at
   checkout, but pay Stripe's 2–4% conversion fee, and saved-card charges stay in
   the org currency.

## Questions for later (option C)

1. **Who carries FX risk?** As written, the tutor is paid exactly their rate and
   the organization margin absorbs FX movement. The alternative pays tutors in
   the family's currency, so tutors carry the risk.
2. **When is the rate locked?**
   - Per booking: simple, but a long weekly enrollment drifts from market.
   - Per billing period: re-quoted each period, so the family's price changes
     slightly.
   - Per lesson charge: most accurate, least predictable for families.
   - Suggestion: lock per billing period and show "rate as of" to families.
3. **FX source and fee.**
   - Stripe FX Quotes API: public preview; locks for 5 minutes, an hour or a
     day for a premium; about a 1% quote charge.
     [FX Quotes API](https://docs.stripe.com/payments/currencies/localize-prices/fx-quotes-api),
     [Connect](https://docs.stripe.com/connect/currencies/fx-quotes-api).
   - A rate feed: free or cheap, but indicative only. Stripe converts again at
     settlement with its own fee.
   - Does the organization add an FX buffer (for example 2%) to its margin?
4. **Rounding.** Round family prices to a "nice" amount in the family currency,
   or exact to the minor unit? Rounding changes tax and refunds.
5. **Refunds.** Always in the original charge currency and amount, so no
   re-conversion. Credit stays in its currency account.
6. **Can a family change currency?** Existing credit stays in the old currency's
   account. Does it get used up first, converted by staff, or refunded?
7. **Tax.** Stripe Tax rates apply to the converted amount. Do any jurisdictions
   need tax shown in a specific currency on invoices?
8. **Which currencies?** Each enabled currency must be one the org's Stripe
   account can charge, and ideally a settlement currency to avoid double
   conversion.
9. **Manual and legacy payments.** Can staff record a payment in a currency the
   family has no account in yet?

## Risks

**Now (option A):**

- **Estimates read as promises.** Label every estimate clearly, with the rate's
  date, and never put one on a receipt or statement total.
- **Minor-unit bugs** if an org's billing currency doesn't have two decimal
  places. The helper in step 4 fixes this.

**Later (option C):**

- **Double conversion:** family currency → Stripe settlement currency → org
  currency → tutor payout currency. Each step can carry a fee.
- **Margin squeeze:** a weak org currency against tutor currencies can wipe out
  the margin on locked bookings. Needs monitoring and a minimum-margin guard.
- **Reporting:** totals across currencies are meaningless without a stated rate
  and date.

## Next steps

- Answer the four questions above.
- Build the "now" steps behind one feature flag. No ADR needed, because how money
  moves doesn't change.
- Keep option C on file. Revisit it with ADR-012 when demand shows up.
