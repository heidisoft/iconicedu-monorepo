# ADR-030 — In-page payments on the academy's own Stripe account, with no platform transaction fee

**Date:** 2026-12-21
**Status:** Proposed

Builds on [ADR-008](008-organization-payment-providers.md) (provider-neutral billing) and
[ADR-011](011-org-stripe-api-keys.md) (an academy's own Stripe key). Changes ADR-008 §9: the
platform no longer takes a fee on payments.

The work is in [plan/feature-in-page-payments-1.md](../../plan/feature-in-page-payments-1.md).

---

## Context

Families pay for bookings, top-ups and bills, and save a card for autopay, through **hosted Stripe
Checkout**. The API creates a Checkout Session and returns its `url`. The web app sends the family to
`checkout.stripe.com`, and the mobile app opens that page in its in-app browser. It works, with cards,
Apple Pay, Google Pay and Link, but it feels like leaving IconicEdu to pay somewhere else.

The product direction is:

- **Families pay the academy, never the platform.** Every academy connects and runs its own Stripe
  account. The platform takes no cut of a payment.
- **The platform will charge academies per active user**, as Slack does, on its own Stripe account. That
  is a later decision and doesn't affect how families pay.
- **Paying should feel like part of the product**, as it does in apps that keep the payment form on their
  own page.

Two facts shape the choice:

- **Settlement listens for Checkout Session events.** `familyPaymentEvent` and `savedPaymentMethodEvent`
  in `stripe-connect.gateway.ts` act on `checkout.session.completed` and
  `checkout.session.async_payment_succeeded`. Booking, billing, tax, adaptive pricing, expiry and saved
  cards are all built on Checkout Sessions.
- **Stripe can show a Checkout Session on our own page.** A session created with `ui_mode: 'elements'`
  (Payment Element, styled by us) or `'embedded_page'` (Stripe's form, inside our page) returns a
  `client_secret` instead of a `url`. Stripe documents that it emits the same webhooks as hosted Checkout.
  The installed SDK (`stripe` 23.4.0, API `2026-12-16`) supports both.

## Decision

### 1. Families pay the academy's own Stripe account, and the platform takes no fee

- An academy connects its own account, as today: create or link one through Stripe Connect (ADR-008),
  or paste its own key (ADR-011). Either way the academy is the merchant, and the money, disputes and
  Stripe fees are theirs.
- **No platform fee on any payment.** `org_payment_providers.application_fee_basis_points` must be 0
  for every provider. A migration sets existing rows to 0 and changes the check to allow only 0, and the
  gateway stops sending `application_fee_amount`. The column and the recorded fee on past checkouts stay
  for history. This replaces ADR-008 §9.
- **What the platform earns comes later,** from a per-user subscription billed on the platform's own
  Stripe account (ADR-008 §6). It needs its own ADR, and nothing in family payments will depend on it.

### 2. The payment form stays on our page, and is still a Checkout Session

- The API keeps creating **Checkout Sessions** for bookings, family payments and card setup, with
  `ui_mode: 'elements'`. It returns the session's `client_secret`, the publishable key and, for a Connect
  account, the account id.
- The web app mounts the **Payment Element** for that session inside our own dialog or page, styled from
  our design tokens with Stripe's Appearance API. 3-D Secure opens as a Stripe overlay on the same page.
  Apple Pay, Google Pay, Link and cards are offered as today.
- **Settlement doesn't change.** The webhook stays the only thing that records a payment. When the form
  reports success, the page shows "Confirming…" and asks the API for the payment's state until the
  webhook has settled it. It never trusts the browser's word.
- `return_url` points back to the same page, for any method that has to redirect. Cards, wallets and
  Link don't.
- If `elements` turns out not to work for one of the account types (Phase 0), we use `embedded_page`.
  That is Stripe's ready-made form inside our page, and it needs no other change.

### 3. The page gets the right publishable key from the API, never from a build setting

| Account                     | Publishable key                                       | Stripe.js gets                      |
| --------------------------- | ----------------------------------------------------- | ----------------------------------- |
| Connect (created or linked) | The platform's, in the API's `STRIPE_PUBLISHABLE_KEY` | The key and `stripeAccount: acct_…` |
| Own key (ADR-011)           | The academy's own `pk_`, entered in Payments settings | The key alone                       |

- A publishable key isn't secret, so it is stored as plain text on `org_payment_providers` next to the
  secret's Vault id. Its live or test mode must match the secret key. **Test the payment form** in
  settings mounts a card setup session, which proves that the two keys belong to the same account.
- An own-key academy without a publishable key keeps the hosted page until staff add one. Nothing stops
  working.

### 4. Apple Pay needs each academy's account to know our web address

- An in-page form shows Apple Pay only on a domain registered with Stripe, and for direct charges the
  registration is on the account that takes the payment. The API registers the web app's address
  (`POST /v1/payment_method_domains`) on each academy's account when it connects or saves a key. **Refresh
  status** registers it again.
- Preview deployments have their own addresses and aren't registered, so Apple Pay doesn't show there.
  Cards, Google Pay and Link still work.

### 5. Mobile opens our own payment page first, and goes native later

- Stripe's native payment sheet for React Native completes PaymentIntents, not Checkout Sessions. Its
  Checkout Session version is in private preview. Moving now would mean a second settlement path.
- So the mobile app opens **our** payment page (`/[orgSlug]/pay/[sessionId]`) in its in-app browser, not
  `checkout.stripe.com`. It shows IconicEdu's form and returns to the app by deep link. Apple Pay and
  Google Pay work in the in-app browser on both platforms.
- The native sheet is adopted once Stripe's Checkout Session support for it is public. It is a follow-up,
  not part of this decision.

### 6. The hosted page stays as the fallback

The API still creates a hosted session when the in-page form can't be used: Stripe.js didn't load, an
own-key academy has no publishable key, or a client asks for it. Every flow keeps working while the new
form is rolled out.

### 7. No feature flag

Tutoring billing isn't in production yet, so this ships on by default under the documented billing
exemption in `docs/codebase/FEATURE_FLAGS.md`, as the rest of the billing work did.

## Alternatives considered

| Option                                                             | Why rejected                                                                                                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keep hosted Checkout                                               | Works, but paying feels like leaving the product, which is the problem.                                                                                                        |
| PaymentIntents with the Payment Element, without Checkout Sessions | A second settlement path beside the Checkout Session one, and we would rebuild tax, adaptive pricing, expiry and saved-card handling that Checkout already does.               |
| `embedded_page` as the first choice                                | Stays on our page, but shows Stripe's own layout. Kept as the fallback if `elements` doesn't work for an account type.                                                         |
| Native payment sheet on mobile now                                 | Needs PaymentIntents (a second settlement path) or a private-preview API. Our own page in the in-app browser gives most of the benefit now.                                    |
| Keep an optional platform fee                                      | The direction is per-user pricing with no cut of payments. A fee would also differ between Connect and own-key academies, since own-key accounts can't carry one (ADR-011 §5). |
| Destination charges on a platform account                          | The platform would become the merchant, holding disputes and refunds for every academy. ADR-008 rejected this, and it conflicts with academies running their own Stripe.       |
| Publishable key as a build setting in web and mobile               | Each academy has its own account and key, so one build value can't serve them. The API knows which account a session is on.                                                    |

## Consequences

### Positive

- Families pay without leaving IconicEdu, on web and from mobile.
- Booking, billing, tax, refunds and settlement don't change: it is still a Checkout Session on the
  academy's account, confirmed by the same webhooks.
- Academies keep every payment, less Stripe's own fees, and own their Stripe relationship.
- The hosted page remains as a fallback, so the rollout can't stop payments.

### Negative / trade-offs

- The web app loads Stripe.js and the form's styling becomes ours to maintain, including errors and
  3-D Secure.
- Own-key academies must also enter a publishable key to get the in-page form.
- Apple Pay depends on domain registration on each academy's account, and doesn't show on preview
  deployments.
- The platform gives up fee income until per-user pricing exists.
- Mobile still shows a browser sheet, though it is ours, until the native sheet can complete a Checkout
  Session.

### Risks

- **`elements` with Connect direct charges** isn't shown in Stripe's Connect examples, which use
  PaymentIntents. Phase 0 proves it in test mode on both account types before anything else is built;
  `embedded_page` is the fallback.
- **Trusting the browser.** The page must show "Confirming…" until the API reports the webhook settled
  the payment. A page that showed "Paid" on the form's word could book a lesson that wasn't paid.
- **Mismatched keys.** A publishable key from another account fails only when the form loads. The settings
  test catches it before families do.
- **Security headers.** The web app has no Content-Security-Policy today. If one is added it must allow
  `js.stripe.com` and Stripe's frames.

## References

- [Implementation plan](../../plan/feature-in-page-payments-1.md)
- [ADR-008 Organization payment providers](008-organization-payment-providers.md)
- [ADR-011 Self-serve Stripe with an organization's own API key](011-org-stripe-api-keys.md)
- [Tutoring Booking and Billing](../operations/tutoring-booking-billing.md)
- `apps/api/src/modules/payments/stripe/stripe-connect.gateway.ts`: the three Checkout Session builders and
  the webhook events settlement uses
- `supabase/migrations/20261206115000_platform_application_fee.sql`
- Stripe: Checkout Sessions `ui_mode` (docs.stripe.com/api/checkout/sessions/create), fulfillment
  (docs.stripe.com/checkout/fulfillment), payment method domains
  (docs.stripe.com/payments/payment-methods/pmd-registration), direct charges in the browser
  (docs.stripe.com/connect/direct-charges)
