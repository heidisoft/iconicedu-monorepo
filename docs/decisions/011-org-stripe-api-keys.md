# ADR-011 — Self-Serve Stripe With An Organization's Own API Key

**Date:** 2026-12-09
**Status:** Proposed
**Changed by:** [ADR-030](030-in-page-payments-on-the-academys-own-stripe.md). The own key is now the only way to connect Stripe; Stripe Connect and the platform's Stripe credentials are retired.

---

## Context

ADR-008 connects each organization's Stripe account through Stripe Connect: staff create a Standard account through hosted onboarding, or link an existing one through OAuth. Both need the platform's Stripe credentials (`STRIPE_SECRET_KEY`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_CONNECT_CLIENT_ID`) in the API's environment. A deployment without them, or an organization that cannot or will not join the platform's Connect integration, cannot take card payments at all.

Organizations should be able to set up payments themselves from **Admin → Settings → Payments**, without platform env changes.

## Decision

1. **A third Stripe connection method, `api_key`.** Billing staff paste their own Stripe secret (`sk_`) or restricted (`rk_`) key. The API checks it against Stripe (`GET /v1/account` for the key's own account) and records that account as the organization's Stripe provider, with status from the account like any other.
2. **Secrets live in Supabase Vault.** The key and the webhook signing secret are stored with `vault.create_secret` (encrypted at rest). `org_payment_providers` keeps only their Vault ids, a masked hint (`rk_live_…a1b2`) and live/test mode. Replacing or removing a key deletes the old secrets. Keys are never returned to the browser, logged or written to audit rows.
3. **One gateway, routed by account.** Every account-scoped Stripe call already takes the account id. The gateway looks the account up: an `api_key` account gets a client built from its own key and no `Stripe-Account` header; a Connect account gets the platform client with the header. Billing, booking, refunds, reconciliation and payouts do not change. Lookups are cached for a minute and cleared when a key changes.
4. **Webhooks per organization.** Events from an organization's own account go to `POST /:orgRef/webhooks/stripe/accounts` (the organization's URL slug, or its id) and are verified with that organization's signing secret, then handled exactly like Connect events. When the API is on a public https address, it registers the endpoint on the organization's account with their key and stores the returned secret. Otherwise (local development, or a key without webhook access) staff create the endpoint, or use `stripe listen`, and paste its signing secret.
5. **No platform fee on own-key accounts.** Application fees exist only on Connect charges, so the database requires `application_fee_basis_points = 0` for `api_key` providers, and the gateway never sends a fee or `refund_application_fee` for them.
6. **Connect stays.** Where platform keys exist, staff can still create or link a Connect account. The two are exclusive: a live Connect account must be disconnected before using a key, and a key must be removed before starting Connect.

## Alternatives considered

| Option                                                    | Why rejected                                                                                                                                          |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-organization platform keys (each org its own Connect) | Connect is a platform integration. Every organization would need to be a Connect platform, which defeats self-serve.                                  |
| Encrypt keys in the API with an env master key            | Adds a required secret to every environment, plus rotation code. Vault is already in Supabase and encrypts at rest without new configuration.         |
| Keep Connect only                                         | Payments stay impossible without platform credentials, which is what organizations asked to avoid.                                                    |
| Webhook URL by organization id only                       | Works, but doesn't match the organization's URLs that staff recognise. The slug is used; the id is still accepted, so a renamed slug can be re-saved. |

## Consequences

### Positive

- An organization can take card payments with nothing in the platform's env.
- Billing and booking code is unchanged; only the gateway knows how an account is reached.

### Negative / trade-offs

- The platform holds organizations' Stripe secrets, which is a bigger blast radius than Connect's delegated access. A restricted key with only the permissions listed in the settings screen limits it.
- No platform fee on these organizations.
- A slug change leaves an already-registered webhook on the old URL until staff save the key again.
- If the organization rolls or deletes the key in Stripe, calls fail. **Refresh status** marks the provider disconnected; nothing does that on its own yet.

### Risks

- Vault access depends on the API's database role (`postgres` on Supabase). A move to a narrower role must keep `vault.create_secret` and `vault.decrypted_secrets` access, or move these calls into security-definer functions.
- Restricted-key permission names change over time. Confirm the list in the settings screen against Stripe before launch.

## References

- [ADR-008 Organization payment providers](008-organization-payment-providers.md)
- `supabase/migrations/20261209040000_org_stripe_api_keys.sql`
- `apps/api/src/modules/payments/stripe/stripe-api-key-store.ts`
- `apps/api/src/modules/payments/stripe/stripe-connect.gateway.ts`
