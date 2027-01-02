---
goal: Families pay on IconicEdu's own pages, into the academy's own Stripe account, with no platform fee
version: '1.0'
date_created: 2026-12-21
last_updated: 2026-12-21
owner: ICONIC Academy Engineering
status: 'In progress'
tags: [feature, billing, payments, stripe, web, mobile, api]
---

# Introduction

![Status: In progress](https://img.shields.io/badge/status-In%20progress-yellow)

The design and its reasons are in [ADR-030](../docs/decisions/030-in-page-payments-on-the-academys-own-stripe.md).
This plan lists the work.

**Depends on** the billing work on `feat/tutoring-enrollment-billing` (ADR-008, ADR-011), which is not
yet in `main`.

**Progress**

| Phase                                           | State                                                  |
| ----------------------------------------------- | ------------------------------------------------------ |
| 0. Prove the in-page form on an own-key account | Planned                                                |
| 1. No platform fee                              | Built                                                  |
| 1b. Own key only: Stripe Connect retired        | Built                                                  |
| 2. API: in-page sessions and keys               | Built (unproven in Stripe test mode until Phase 0)     |
| 3. Web: the payment form                        | Built, except the e2e part of TASK-021 (needs Phase 0) |
| 4. Mobile: our own payment page                 | Built (device testing pending Phase 0)                 |
| 5. Native payment sheet                         | Later                                                  |
| 6. Per-user platform pricing                    | Later, own ADR                                         |

## 1. What works today

| Area                    | Today                                                                       | Gap                                         |
| ----------------------- | --------------------------------------------------------------------------- | ------------------------------------------- |
| Booking payment         | `createBookingCheckoutSession`: hosted page, `success_url` and `cancel_url` | The family leaves for `checkout.stripe.com` |
| Top-up and bill payment | The family checkout builder: hosted page                                    | The same                                    |
| Saving a card           | Card setup builder (`mode: 'setup'`): hosted page                           | The same                                    |
| Mobile                  | `WebBrowser.openBrowserAsync(url)` on Stripe's page                         | Shows Stripe, not IconicEdu                 |
| Settlement              | Webhooks: `checkout.session.completed` and `async_payment_succeeded`        | None. Keep it exactly as it is              |
| Platform fee            | `application_fee_basis_points`, 0 to 2000, Connect accounts only            | Should be none                              |
| Publishable keys        | None stored, and refused in settings                                        | Needed to show a form on our page           |
| Apple Pay domains       | Not registered (hosted Checkout doesn't need it)                            | Needed for an in-page form                  |

## 2. Real situations

| Situation                                                 | What should happen                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| A parent books a class and pays by card                   | The form opens in the booking dialog. They pay, see "Confirming…", then the booking is confirmed.      |
| A parent pays with Apple Pay on an iPhone                 | The Apple Pay button shows in the same form, on production. Not on a preview deployment.               |
| The card needs 3-D Secure                                 | Stripe's check opens over our page, and the parent returns to the same form.                           |
| The card is declined                                      | The form says why and the parent tries another card. Nothing is booked.                                |
| The form reports success but the webhook is late          | "Confirming…" stays until the API settles it. After 60 seconds: "We'll email you when it's confirmed." |
| The parent closes the tab after paying                    | The webhook settles it anyway, as today.                                                               |
| An own-key academy hasn't entered a publishable key       | The parent is sent to the hosted page, as today.                                                       |
| Staff enter a publishable key from another Stripe account | **Test the payment form** in settings fails and says the keys don't match.                             |
| Stripe.js doesn't load (blocked or offline)               | The page offers "Pay on Stripe's page instead", which opens the hosted page.                           |
| A parent pays from the mobile app                         | Our own payment page opens in the in-app browser and returns to the app when done.                     |
| A Connect academy had a platform fee                      | It is 0 from the migration on. Fees already taken stay on their payments.                              |

## 3. Design

### Contract

```ts
// packages/shared-types: what every "pay" or "save a card" route returns
type CheckoutStart =
  | {
      kind: 'in_page';
      sessionId: string;
      clientSecret: string;
      publishableKey: string;
      stripeAccount: string | null;
    }
  | { kind: 'redirect'; url: string };
```

As built, this is `CheckoutStartVM`. Clients send `ui: 'in_page' | 'hosted'` (default `hosted`). A page waiting on
an in-page payment reads `CheckoutStateVM` from `GET /billing/:orgId/checkouts/:sessionId`. The API answers `redirect` whenever the in-page form can't be
used (§6 of the ADR), so an old client keeps working.

### Data

- `org_payment_providers.application_fee_basis_points`: set to 0, with the check changed to `= 0`.
- `org_payment_providers.stripe_publishable_key text`: own-key accounts only, `pk_live_` or `pk_test_`
  matching the secret key's mode.
- `org_payment_providers.payment_method_domain text`: the web host last registered on the account, so it is
  registered again when the host changes. **Refresh status** always registers it again.

### Environment

None. `STRIPE_PUBLISHABLE_KEY` was added for Connect academies, then removed with the platform's other
Stripe credentials (`STRIPE_SECRET_KEY`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_CONNECT_CLIENT_ID`)
when Stripe Connect was retired (DEC-03).

## 4. Implementation

Each phase works by itself. Finish its tests before starting the next.

### Phase 0: prove the in-page form on both account types

GOAL: know before release that `elements` works on an own-key account.

| Task     | Work                                                                                                                                           |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-001 | In Stripe test mode, create a `ui_mode: 'elements'` booking session on an own-key test account, and pay it from a scratch page with Stripe.js. |
| TASK-002 | Confirm `checkout.session.completed` reaches each webhook and settles through the existing code, unchanged.                                    |
| TASK-003 | Register a test domain on each account and confirm Apple Pay shows in Safari.                                                                  |
| TASK-004 | Record the result in ADR-030. If `elements` fails for an account type, switch the decision to `embedded_page` before Phase 2.                  |

**Done when** both account types pay in-page in test mode and the payment settles through today's webhook
code.

### Phase 1: no platform fee

| Task     | Work                                                                                                                                           |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-005 | Migration: set `application_fee_basis_points` to 0 everywhere and change its check to `= 0`. Keep the column and past `application_fee_minor`. |
| TASK-006 | Stop computing and sending `application_fee_amount` and `refund_application_fee` in the gateway, booking checkout and family billing.          |
| TASK-007 | Update ADR-008 §9 to point to ADR-030, and the billing operations doc.                                                                         |

**Done when** no Checkout Session or refund carries a platform fee, and pgTAP refuses a non-zero fee.

### Phase 2: API: in-page sessions and keys

| Task     | Work                                                                                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-008 | `CheckoutStart` in shared-types, and a `ui` choice on the booking, family payment and card setup routes.                                                                   |
| TASK-009 | Gateway: the three session builders take `ui`. In-page sets `ui_mode: 'elements'` and `return_url` instead of `success_url` and `cancel_url`, and returns `client_secret`. |
| TASK-010 | Load the form with the academy's own publishable key (ADR-030 §3). Answer `redirect` when there isn't one.                                                                 |
| TASK-011 | Migration and settings: store an own-key academy's publishable key, check its mode, and never accept a secret key in that field.                                           |
| TASK-012 | Register the web app's address on the academy's account when it connects or saves a key, and on **Refresh status**. Record when.                                           |
| TASK-013 | `GET` a payment's settlement state by session, for the page's "Confirming…" step. Only the family that started it may read it.                                             |
| TASK-014 | ~~`STRIPE_PUBLISHABLE_KEY` wired into every consumer.~~ Removed with Stripe Connect (DEC-03).                                                                              |

**Done when** each route returns an in-page session for both account types, and `redirect` where it
can't, with unit tests for the choice and a database test for the key rules.

### Phase 3: web: the payment form

| Task     | Work                                                                                                                                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TASK-015 | Add `@stripe/stripe-js` and `@stripe/react-stripe-js` to `apps/web`. One `PaymentForm` component in `apps/web/components/payments`: mounts the session, styles it from our tokens.                                                                           |
| TASK-016 | Use it in the booking dialog (`book/booking-flow.tsx`), top-ups and bills (`billing/family-billing-screen.tsx`) and card setup.                                                                                                                              |
| TASK-017 | "Confirming…" until the API reports settlement, then the existing success state. A timeout message after 60 seconds.                                                                                                                                         |
| TASK-018 | Fallback link to the hosted page when Stripe.js fails or the API answers `redirect`.                                                                                                                                                                         |
| TASK-019 | `/pay#session=…&secret=…` (`payPagePath` in shared-types): the same form on a public page of its own, for the mobile app. The secret stays in the fragment. Once paid it opens the app's `return` link (custom schemes only), and the app checks settlement. |
| TASK-020 | Publishable key in settings, checked against the secret key's mode, and **Test the payment form** (`POST .../stripe/test-form`): mounts a card setup session that belongs to no family, to prove the keys belong to one account. **Built.**                  |
| TASK-021 | Tests: the form's states with Stripe.js mocked and the fallback: **built**. Still to do: an e2e payment in Stripe test mode with `4242…` and the 3-D Secure card `4000 0027 6000 3184` (needs Phase 0's test accounts).                                      |

**Done when** a booking, a top-up and a card setup complete on the page in test mode, including 3-D
Secure, and the hosted fallback still works.

### Phase 4: mobile: our own payment page

| Task     | Work                                                                                                                                                                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TASK-022 | Open `/pay#…` in the in-app browser instead of Stripe's page. **Built.** The page needs no sign-in, so no session hand-off.                                                                                                                          |
| TASK-023 | **Built differently:** no deep link back. A deep link would also go through Expo Router, and `openAuthSessionAsync` shows iOS's sign-in prompt. The family closes the browser, then the app polls the state route for up to 6 seconds and refreshes. |
| TASK-024 | Tests for opening, waiting and a failed payment. **Built.**                                                                                                                                                                                          |

**Done when** a parent pays from the app on iOS and Android, sees IconicEdu's page, and lands back in the
app with the payment shown.

### Phase 5: native payment sheet (later)

Adopt `@stripe/stripe-react-native` once Stripe's Checkout Session support for it is public. It needs a
development build and a config plugin. Until then Phase 4 stands.

### Phase 6: per-user platform pricing (later, its own ADR)

The platform bills each academy per active user on the platform's own Stripe account, with Stripe
Billing and a seat quantity. Nothing in family payments depends on it.

## 5. Dependencies

- Phase 0 decides between `elements` and `embedded_page` and comes first.
- Phase 1 stands alone and can ship first.
- Phase 3 needs Phase 2. Phase 4 needs the page from TASK-019.

## 6. Decisions needed

| ID     | Question                                                                 | Recommendation                                                                                                                                                                                    | Blocks  |
| ------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| DEC-01 | Remove the platform fee entirely, or keep the column at 0?               | Keep the column at 0 for history, with a check that refuses anything else.                                                                                                                        | Phase 1 |
| DEC-02 | `elements` (our styling) or `embedded_page` (Stripe's form on our page)? | `elements`, if Phase 0 shows it works on both account types.                                                                                                                                      | Phase 2 |
| DEC-03 | Keep Connect onboarding, or own keys only?                               | **Decided: own keys only.** Connect, its routes, webhook, callback page and the platform's Stripe credentials are removed; existing Connect rows are `disconnected` (migration `20261227062000`). | Done    |

## 7. Testing

- **Database:** pgTAP for the fee check and the publishable key rules.
- **API:** unit tests for choosing `in_page` or `redirect`, the session parameters per account type, and
  who may read settlement state.
- **Web:** the form's states, the fallback, and e2e payments in Stripe test mode.
- **Unchanged:** the existing webhook and settlement tests pass without edits.

## 8. Risks

- **Trusting the browser:** the page waits for the API, never the form's success callback alone.
- **Mismatched keys:** the mode is checked when the key is saved. A key from another account of the same mode is
  caught by **Test the payment form** (TASK-020). If staff never run it, the family's form shows Stripe's error
  and offers Stripe's page.
- **Redirect payment methods on the pay page:** a method that leaves for a bank and comes back lands on the web
  `return_url` (the billing or booking page), which asks the in-app browser to sign in. Cards, Apple Pay and
  Google Pay confirm without leaving. Limit the pay page to those methods if this shows up in practice.
- **Apple Pay on previews:** not shown, by design. Test it on production or a registered staging domain.

## 9. Files most affected

- `apps/api/src/modules/payments/stripe/stripe-connect.gateway.ts`, `payment-providers.service.ts`
- `apps/api/src/modules/booking/booking-checkout.service.ts`, `apps/api/src/modules/billing/family-billing.service.ts`
- `packages/shared-types` (checkout contracts)
- `apps/web/components/payments/` (new), `book/booking-flow.tsx`, `billing/family-billing-screen.tsx`,
  `admin/settings/payments/stripe-api-key-panel.tsx`
- `apps/mobile/app/(app)/billing/index.tsx`
- `supabase/migrations/` (new) and `supabase/tests/`
- `docs/operations/tutoring-booking-billing.md`, `docs/operations/deployment.md`
