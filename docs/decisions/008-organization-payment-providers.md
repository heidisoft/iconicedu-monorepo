# ADR-008 — Organization Payment Providers: Provider-Neutral Billing With Stripe Connect and Manual Adapters

**Date:** 2026-12-06
**Status:** Proposed
**Changed by:** [ADR-030](030-in-page-payments-on-the-academys-own-stripe.md). Stripe Connect is retired: academies connect Stripe only with their own key ([ADR-011](011-org-stripe-api-keys.md)), and the platform takes no fee (§9).
**Changed by:** [ADR-031](031-one-audit-log-for-everyone.md). `billing_audit_events` moves into the shared `audit_events` table.

---

## Context

Each organization is the merchant of record for its families' payments (CON-005 in `plan/feature-tutoring-enrollment-billing-1.md`). The plan chose Stripe Connect direct charges (ALT-014), but organizations also take bank transfers, cash and phone payments today, and some may want PayPal or operate where Stripe is unavailable. Families should get a Stripe Checkout experience with Link and saved cards where the organization uses Stripe.

Billing staff need to connect the organization's payment account from settings, without engineering help, and see whether it can take payments.

## Decision

1. **Billing is provider-neutral.** The ledger, bills and booking record which provider took a payment and that provider's reference (`billing_ledger_postings.external_reference`), never provider-specific columns. Booking and billing ask a provider what it can do (online checkout, saved methods, automatic charges, provider refunds) instead of naming it.
2. **Each provider is an adapter** behind one `PaymentProviderAdapter` contract (`apps/api/src/modules/payments`). The contract covers connection, status and capabilities. Checkout, saved methods and refunds are Stripe gateway operations that booking and billing call only after checking those capabilities.
3. **Two adapters ship first:**
   - **Stripe**, on the organization's own **Standard** (full-Dashboard) connected account. Staff either create one through Stripe's hosted onboarding (Account Links) or link an existing Stripe account through Connect OAuth, which keeps its payment history and Dashboard. Status follows Stripe's `account.updated` and `account.application.deauthorized` webhooks, re-reading the account so out-of-order events cannot regress it.
   - **Manual** (bank transfer, cash, phone), with instructions families see. Staff record each payment; nothing charges automatically.
4. **One row per organization and provider** in `org_payment_providers` holds connection, status and capability inputs. The database refuses an active Stripe provider without charges enabled, an active manual provider without instructions, and one Stripe account for two organizations. Every change writes `billing_audit_events`.
5. **Families pay through Stripe Checkout** on the organization's account (direct charges), with cards, wallets and Link (TASK-006). A verified payment is settled by booking through a `PaidCheckoutObservers` registry that payments exposes and booking registers with, so payments never imports booking; a sweep on the classroom dispatch worker retries any settlement the webhook could not finish.
6. The IconicEdu **platform** Stripe account is separate from any organization's account, including ICONIC Academy's own.
7. **Family payments, saved cards and autopay** use the same pattern (TASK-011, TASK-013). Families pay top-ups and bills through Checkout and save a card with Checkout in setup mode. Autopay charges the saved card off-session from the dispatch worker. Payments records verified results and notifies a `FamilyPaymentObservers` registry, which billing registers with to settle them.
8. **Refunds go back through the provider that took the payment** where it can refund (TASK-012). Otherwise staff record a manual payout with its reference.
9. **Superseded by [ADR-030](030-in-page-payments-on-the-academys-own-stripe.md): the platform takes no fee on payments.** As first decided: **an optional platform application fee** (`org_payment_providers.application_fee_basis_points`, default 0) is added to each online direct charge and recorded on the payment. Only platform operations set it; no API writes it.

## Alternatives considered

| Option                                                        | Why rejected                                                                                                                                                                                                                                         |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stripe-only billing with Stripe ids on ledger rows            | Every later provider, and manual payments, would need ledger and bill changes. Manual payments already exist, so neutrality costs little now.                                                                                                        |
| Express or Custom connected accounts                          | The platform would own disputes, onboarding screens or negative balances. Standard keeps the organization as a full Stripe merchant, as the plan's merchant-of-record rule requires, and allows linking an existing account.                         |
| Using ICONIC Academy's current Stripe account as the platform | Mixes one organization's sales with platform fees and would need untangling when a second organization joins.                                                                                                                                        |
| PayPal as a third adapter now                                 | PayPal's partner onboarding needs PayPal's approval as a platform and a second full integration (checkout, vaulting, refunds, disputes). Deferred until organizations ask; Stripe may offer PayPal as a payment method in some countries without it. |
| Payment links per family                                      | Nothing ties a link to a booking hold or ledger entry, and links do not expire with the hold. Checkout Sessions created per payment will (TASK-006).                                                                                                 |

## Consequences

### Positive

- A new provider is a new adapter and capability set; the ledger, bills and booking do not change.
- Organizations without Stripe can still bill through manual payments, with pay-after-lessons booking.
- Staff connect Stripe from settings; Stripe collects identity and bank details.

### Negative / trade-offs

- Capabilities differ, so every screen must check them. A manual-only organization cannot offer instant lesson-credit booking.
- Saved cards live on each organization's Stripe account; a family with two academies saves a card twice.
- Each provider adds its own webhooks, refunds and reconciliation to support.

### Risks

- Stripe onboarding options change; confirm Account Links and OAuth guidance for Standard accounts before launch.
- The organization can revoke access in Stripe at any time. The provider becomes `disconnected` and payments stop until staff reconnect.
- Connect availability depends on each organization's country (DEP-007).

## References

- [Tutoring Booking and Billing](../operations/tutoring-booking-billing.md)
- `supabase/migrations/20261206109000_org_payment_providers.sql`
- `apps/api/src/modules/payments/`
