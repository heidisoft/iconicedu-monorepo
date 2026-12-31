# Architecture Decision Records

## Purpose

Canonical index for major architectural decisions in the repository.

## Intended Audience

Engineers who need rationale for technical choices or need to record a new decision.

## Last Updated

2026-10-03

## Related Docs

- [Documentation Hub](../README.md)
- [Architecture Overview](../codebase/ARCHITECTURE.md)

An Architecture Decision Record (ADR) documents a significant architectural choice: the context that led to it, the decision made, and the consequences.

ADRs are written when a decision is made and are **never deleted** — if a decision is reversed, a new ADR is written that supersedes the old one. This gives future contributors (and your future self) a record of why things are the way they are.

## Index

| ADR                                                                      | Title                                                                                            | Status   |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | -------- |
| [001](001-monorepo-turborepo-pnpm.md)                                    | Monorepo with Turborepo and pnpm                                                                 | Accepted |
| [002](002-supabase.md)                                                   | Supabase as database and auth platform                                                           | Accepted |
| [003](003-expo-react-native.md)                                          | Expo for cross-platform mobile                                                                   | Accepted |
| [004](004-api-first-frontend-boundary.md)                                | API-first frontend data boundary                                                                 | Accepted |
| [005](005-zoom-video-sdk-live-sessions.md)                               | Zoom Video SDK as a live-session video provider                                                  | Accepted |
| [006](006-private-message-safeguarding.md)                               | Safeguarding rules for private channel messages                                                  | Proposed |
| [007](007-booked-classroom-provisioning.md)                              | Booked classroom provisioning: leased queue plus a classroom-ready event                         | Proposed |
| [008](008-organization-payment-providers.md)                             | Organization payment providers: provider-neutral billing with Stripe Connect and manual adapters | Proposed |
| [009](009-stripe-tax-rates-and-price-breakdown.md)                       | Stripe Tax sets the organization tax rate; the API keeps discounts and shows both on Stripe      | Proposed |
| [010](010-org-roles-and-permissions.md)                                  | Built-in role permissions, custom staff roles and a primary owner, enforced by the API           | Proposed |
| [011](011-org-stripe-api-keys.md)                                        | Self-serve Stripe with an organization's own API key, kept in Vault, alongside Connect           | Proposed |
| [012](012-granular-permissions-and-editable-builtin-roles.md)            | Per-action admin permissions and organization-editable Admin and Staff roles                     | Proposed |
| [013](013-member-rules-and-org-audit-log.md)                             | Member rules for sign-up and messaging, and an organization audit log                            | Proposed |
| [014](014-granular-billing-permissions.md)                               | Granular billing permissions, granted by owners through roles                                    | Proposed |
| [015](015-messaging-access-follows-roles.md)                             | Messaging access follows roles, checked in the database too                                      | Proposed |
| [016](016-review-support-and-hosting-follow-roles.md)                    | Reviewing private messages, answering support and hosting follow roles                           | Proposed |
| [017](017-introductory-offers-replace-trials.md)                         | Introductory offers replace trial lessons, with a "not a fit" guarantee                          | Accepted |
| [018](018-notice-before-class-price-increases.md)                        | Families get notice before the price of their class goes up                                      | Accepted |
| [019](019-late-cancel-allowance-with-tutor-share.md)                     | Families get a late-cancel allowance, and the tutor is still paid a share                        | Accepted |
| [020](020-tutor-set-cancellation-terms.md)                               | Tutors set their cancellation terms, and the academy approves them                               | Accepted |
| [021](021-lesson-moves-need-no-approval.md)                              | Lesson moves need no approval; a family can answer a tutor's move                                | Accepted |
| [022](022-reports-have-their-own-permissions.md)                         | Reports have their own role permissions; only owners grant the finance report                    | Accepted |
| [023](023-configurable-automatic-offers.md)                              | Automatic offers that staff switch on per academy, subject, tutor or classroom                   | Accepted |
| [024](024-monthly-offers-welcome-and-topup-bonus.md)                     | Monthly-lessons savings, a new-child welcome and a top-up bonus                                  | Accepted |
| [025](025-one-off-extra-lessons.md)                                      | Families can book one extra lesson on a weekly class                                             | Accepted |
| [026](026-family-price-separate-from-tutor-pay.md)                       | Set the family price separately from tutor pay                                                   | Accepted |
| [027](027-margins-for-tutors-paid-in-another-currency.md)                | Margins for tutors paid in another currency, and a margin per tutor                              | Accepted |
| [028](028-conversation-types-and-one-access-rule.md)                     | Conversation types with fixed rules, and one place that decides access                           | Accepted |
| [029](029-dedicated-staff-for-families-and-classrooms.md)                | Dedicated staff for families and classrooms: responsibility, never access                        | Accepted |
| [030](030-in-page-payments-on-the-academys-own-stripe.md)                | In-page payments on the academy's own Stripe account, with no platform fee or Stripe Connect     | Proposed |
| [031](031-one-audit-log-for-everyone.md)                                 | One audit log for the whole product, shown to admins, staff and everyone else, with pino logs    | Proposed |
| [032](032-tutor-self-service-switched-on-by-scope.md)                    | Tutor self-service: invites, extra lessons and lesson counts, switched on by scope               | Proposed |
| [033](033-gifts-to-tutors-through-the-academy.md)                        | Gifts to tutors through the academy, paid out with the tutor's pay                               | Proposed |
| [034](034-one-feature-flag-mechanism-posthog-only.md)                    | One feature flag mechanism for web, mobile and the API: PostHog only                             | Proposed |
| [035](035-one-family-pricing-rule-in-the-familys-currency.md)            | One family pricing rule, families billed in their own currency, and the card fee on the bill     | Accepted |
| [036](036-staff-teams-for-classrooms.md)                                 | Staff teams that look after classrooms                                                           | Accepted |
| [037](037-teams-grant-permissions-on-what-they-look-after.md)            | Teams grant permissions on what they look after                                                  | Accepted |
| [038](038-finish-moving-frontend-table-access-to-the-api.md)             | Finish moving frontend table access to apps/api, in phases                                       | Accepted |
| [039](039-remove-the-service-role-key-from-web.md)                       | Remove the service-role key from web                                                             | Accepted |
| [040](040-admin-polish-no-extra-fees-and-org-add-ons.md)                 | Admin polish, no extra fees, and add-ons an organization switches on                             | Accepted |
| [041](041-lessons-change-in-the-classroom-and-a-plain-billing-page.md)   | Lessons change in the classroom, and Billing is only about money                                 | Accepted |
| [042](042-class-prices-group-billing-and-self-service-lesson-changes.md) | Class prices for tutor and family, group billing, and self-service lesson changes as an add-on   | Accepted |
| [043](043-prices-by-tutor-subject-and-grade.md)                          | Prices by tutor, subject and grade, class overrides, and currency agreed at sign-up              | Accepted |
| [044](044-one-answer-completes-a-lesson-and-pay-is-reviewed.md)          | One answer completes a lesson, and tutor pay is reviewed before it goes out                      | Accepted |
| [045](045-activate-a-classroom-from-a-past-date.md)                      | Activate a classroom from a past date and bill the lessons already completed                     | Proposed |

## Creating a new ADR

Copy `template.md` and name the file `NNN-short-title.md` where `NNN` is the next available number.

```bash
cp docs/decisions/template.md docs/decisions/004-my-decision.md
```

Fill in all sections. Status options:

- **Proposed** — under discussion, not yet decided
- **Accepted** — decision made, in effect
- **Deprecated** — no longer current, but not reversed
- **Superseded by [NNN]** — reversed by a later ADR
