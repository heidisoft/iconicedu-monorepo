# ADR-040 — Admin polish, no extra fees, and add-ons an organization switches on

**Date:** 2026-12-26
**Status:** Accepted 2026-12-26; built 2026-12-26, one step at a time (§12)

Supersedes the card fee of [ADR-035](035-one-family-pricing-rule-in-the-familys-currency.md)
(phase 2) and the gift processing fee of [ADR-033](033-gifts-to-tutors-through-the-academy.md).
Keeps [ADR-030](030-in-page-payments-on-the-academys-own-stripe.md)'s rule that the platform takes
no fee. Keeps [ADR-026](026-family-price-separate-from-tutor-pay.md)'s rule that tutors never see what
families pay, and enforces it on the one page that still showed it. Adds organization add-ons,
which are not feature flags: [ADR-034](034-one-feature-flag-mechanism-posthog-only.md) still
governs flags.

---

## Context

A review of the admin area and the parent's mobile home on 2026-12-26 listed seventeen changes.
They fall into five groups.

**Pages that do not behave like the rest of admin.** Classrooms and people can be created, edited,
paused or archived and restored, from row actions and from their own page, with Active and
Archived views. The Families list (`/admin/users/families`) is read-only apart from a Staff
shortcut. A family can't be renamed, archived or restored, and its lead can't be changed or
handed over from it. The Teams page (`/admin/users/teams`) stacks three unrelated things on one
page: the teams themselves, Support routing, and the Newcomer team that new families and tutors
join.

**Tabs on a person's admin page that duplicate other pages or show too much.**

- A tutor's **Rates** tab shows "Family pricing for this tutor", with what families pay. It is
  shown to anyone with `billing.view`. Under ADR-037 a team can grant that permission, and a tutor
  can be on a team. Tutors must never see family prices.
- A tutor's **Lessons** and **Earnings** tabs repeat the tutor's home tiles, the Earnings page and
  the staff billing pages.
- A staff member's **Access** tab lists the permissions they hold and where each comes from.
  Settings → Roles already manages this, and the page should say which teams the person is on
  instead.
- A tutor's **Self-service** tab and a staff member's **Looks after** tab need the same layout
  as the other admin editors.

**Fees.** We add two charges on top of what families pay:

- Staff can pass a card fee on to families (Settings → Payments → Card fees), at a rate and
  fixed amount they type in.
- Gifts add a processing fee (2.9% + 30 by default) so the tutor gets the whole gift.

Both are estimates we set, not what the payment provider charges. Stripe always takes its fee out
of the academy's payout and can't bill the payer for it. Charging the payer the fee therefore
means a surcharge, and surcharges on consumer cards are banned in the EU and UK and limited in
some US states. The product owner decided on 2026-12-26 that we charge nothing extra: families pay
the price, and the provider's own fee is whatever it takes.

**Features every organization gets whether it wants them or not.** Gifts, dedicated staff and
teams, assessments, community channels and parent referrals are each useful to some academies
and noise to others. Their menus, reports and notifications appear for everyone.

**Smaller gaps:**

- Tutor options doesn't use the admin editor layout.
- The academy currency can only be read, under Payments → Currencies.
- Currencies doesn't say how many tutors are paid in each currency.
- Mobile booking doesn't start with a student selected when a family has only one child (web
  does).
- The parent's mobile home shows a large "Your contact" card above the week's lessons.

## Decision

### 1. Families have a full life cycle, like classrooms

The Families list gets the shared admin row actions and views:

- **Views:** Manage families, Mine and Needs a lead list active families; Archived lists the
  archived ones.
- **Row actions:**
  - Edit renames the family.
  - The row menu offers Change lead and team, then Archive, or Restore on an archived family.
  - Each action is shown only to readers allowed to use it: `users.update` to rename,
    `users.remove` to archive or restore, from the role or from a team that looks after the
    family (ADR-037).
- **A family page:** guardians, children, lead and team, pending invites and billing summary,
  with the same actions.

Archiving a family sets `families.archived_at` and hides it from the active lists. Its links,
its people's accounts and its billing history stay as they were, so restoring needs nothing
else. The API refuses to archive while the family has an active or paused enrollment, or an
issued bill that isn't paid, and says which one blocks it.

Staff assignment uses the same pattern wherever it appears, on the family, the classroom and the
person: assign, change, remove and hand over. Each change goes to the audit log (ADR-031) with
its reason.

### 2. Teams page splits into sub-pages

Under Users → Teams, three menu items replace the one page:

- **Teams:** the list, and each team's page.
- **Support routing.**
- **Newcomers:** the team new families and tutors join.

Each sub-page has its own address, so links and the back button work.

### 3. Family prices are for staff who set prices, never for tutors

The family-pricing section of a tutor's Rates tab needs `billing.settings`, the permission that
sets prices. `billing.view` isn't enough. The API leaves family prices out of the rates answer
for any reader who is not staff (profile kind `staff`) with `billing.settings`, whatever teams
they are on, so a tutor can't see them by calling the API either. A test reads the endpoint as a
tutor who holds `billing.view` through a team and expects no family price.

### 4. A tutor's page keeps profile, availability, rates and self-service

The **Lessons** and **Earnings** tabs go. Lessons are on the tutor's home and in Classrooms, and
earnings are on the Earnings page and under Billing → Tutor earnings. The **Self-service** tab is
rebuilt in the admin editor layout: one card for each scope (invites, extra lessons, lesson
counts), each showing its current choice, where it comes from and a short explanation.

### 5. A staff member's page shows their teams, not their permissions

The **Access** tab is replaced by **Teams**: the teams the person is on, each with what it looks
after and a link to it. Permissions stay in Settings → Roles. The **Looks after** tab is rebuilt
as a table of families and classrooms, with each one's role (lead or team) and the change actions
from §1.

### 6. We charge nothing on top of the price

- **Card fees:** the Card fees setting, its page and its menu item go. A forward migration drops
  `family_card_fee_settings`, `family_payments.card_fee_minor` and `card_fee_tax_minor`. Nothing
  has shipped, so no history is lost. Checkout, bill payment, top-up, autopay and auto-reload
  charge exactly the amount due.
- **Gifts:** the processing fee and its settings go. A family pays the gift amount, and the tutor
  is owed the whole gift. The academy bears the provider's fee, as it does on lesson payments.
  Dropping the fee columns is part of the same migration.
- **No platform fee:** the platform still takes none (ADR-030).
- **Reporting the provider's fee:** reports show the provider's real fees, read from payout
  reconciliation (the balance transactions it already imports), labelled as what the provider
  took. They're never a line on what a family pays.

### 7. Tutor earnings in sections

Billing → Tutor earnings becomes a section page, like the other billing areas, with separate
sections for:

- **This month:** estimated pay by tutor;
- **Cover-ups owed;**
- **Payouts;**
- **Margin:** what families paid less tutor pay, before the provider's fees, which are shown
  separately as reported in §6.

No fee is added or deducted anywhere in tutor pay.

### 8. Add-ons an organization switches on

The **core package** is always on for every organization:

- classrooms and the class schedule
- live sessions
- channels, messaging and direct messages
- notifications
- support and message safety (reports and moderation)
- booking and family billing
- tutor pay
- the audit log and activity

The **add-ons** are off until an owner switches them on:

| Add-on                  | What it turns on                                                                  |
| ----------------------- | --------------------------------------------------------------------------------- |
| Tutor gifts             | Gifts from families, the gifts admin page and gift reports                        |
| Dedicated staff & teams | Leads and teams on families and classrooms, cover, handover, Teams, "Looks after" |
| Assessments             | Tests, curriculum and deliveries, for staff and students                          |
| Community channels      | Community channels for adults and held posts                                      |
| Parent referrals        | Referral links, rewards and referral reports                                      |

How it works:

- **Storage:** a new table, `org_add_ons (org_id, add_on, enabled, changed_at, changed_by)`,
  written only through `apps/api`. Every change goes to the audit log.
- **Where owners switch them:** Settings → Add-ons, one card per add-on, saying what it adds.
  Turning one off hides it and keeps its data. Turning it back on brings the data back.
- **Enforcement:**
  - The API checks the add-on on every endpoint the add-on owns, with the existing
    permission check, and answers 404 when it's off.
  - Web and mobile menus, tiles, reports and notifications follow the same answer, returned by
    the API with the organization's settings. The apps never decide this themselves.
- **Not a feature flag:** a PostHog flag (ADR-034) decides whether the platform has released
  something. An add-on decides whether this organization uses it. Where both exist (parent
  referrals), both must be on.
- **Organizations that exist today:** Assessments and Parent referrals are
  already on `main`, so the migration switches them on for organizations that have used them.
  Gifts, Dedicated staff & teams and Community channels are new on this branch and start off.

### 9. Smaller changes

- **Tutor options:** rebuilt in the admin editor layout, with a page heading, cards per group
  and a save bar.
- **Academy currency in General:** Settings → General shows the academy currency. Staff can
  change it until the organization's first charge. From then on it is read-only, with a note
  saying why: prices, ledgers and payouts are kept in it.
- **Tutors per payout currency:** Currencies shows how many tutors are paid in each currency,
  next to how many families pay in it.
- **Booking starts on a student:** on mobile, as on web, booking selects the family's only child
  and skips the Student step. With several children it starts on the first. A guardian can
  still change the student.
- **Parent's mobile home:**
  - With no lessons coming, "Your contact" stays a card.
  - With lessons coming, the card goes, and the Support button at the top right becomes the
    contact: their avatar and "Ask Marc". The button opens the same ask-a-question sheet.
  - Families without a dedicated contact keep the Support button.

### 10. What is not changing

- Billing permissions (ADR-010).
- Teams granting permissions on what they look after (ADR-037).
- Payments on the academy's own Stripe account (ADR-030).
- The one pricing rule in the family's currency (ADR-035, apart from its card fee).

### 11. Feature flags

None of this is behind a feature flag. Nothing on this branch has shipped, and the add-ons of §8
are the product's own switch.

### 12. Build order

Each step is one change, with tests, merged on its own:

1. Families life cycle and the staff assignment pattern (§1).
   - 1a: views, row actions, rename, archive and restore. Built 2026-12-26.
   - 1b: the family page. Built 2026-12-26.
2. Teams sub-pages (§2). Built 2026-12-26.
3. Family prices for staff only (§3), then the tutor page tabs (§4). Built 2026-12-26.
4. Staff page: Teams tab and "Looks after" (§5). Built 2026-12-26. The access endpoint
   (`GET /org-roles/:orgId/members/:accountId/access`) is kept for Settings → Roles.
5. No extra fees (§6). Built 2026-12-26 (`20261231020000_no_extra_fees.sql`). The payouts
   report already showed the provider's real fees from reconciliation; it now labels them
   **Stripe's fees**.
6. Tutor earnings sections (§7). Built 2026-12-26: Tutor earnings, Cover-ups owed, Tutor
   payouts (with gifts owed) and Margin are separate pages in the billing menu.
7. Add-ons (§8).
   - 7a. Built 2026-12-26 (`20261231030000_org_add_ons.sql`): the table, Settings → Add-ons
     (owners switch, audited), `addOns` on `/org-access/.../me`, the `AddOnGuard`, and Tutor
     gifts enforced end to end. See [Organization Add-ons](../operations/org-add-ons.md).
   - 7b. Built 2026-12-26 (`20261231040000`, `20261231050000`, `20261231051000`): Dedicated
     staff & teams, Assessments, Community channels and Parent referrals are enforced in the
     API, in SQL where other functions ask, and on web and mobile.
   - **Learning spaces** was dropped as an add-on on 2026-12-26: in this product learning
     spaces are the classrooms, which are core.
8. Tutor options layout, academy currency, tutors per currency (§9). Built 2026-12-26
   (`20261231060000_academy_currency_changed_audit.sql`): Tutor options has a card per group and
   a save bar on its two settings forms; Settings → General changes the academy currency until
   the first booking hold, family credit account, lesson charge or payment, moving every billing
   setting and each family that had chosen the old one; Currencies shows tutors paid in each
   currency.
9. Booking starts on a student, and the parent's mobile home (§9). Built 2026-12-26: mobile
   booking selects the only child (settled, with **Change**) or the first of several; the
   parent's mobile Home keeps the contact card until lessons are coming, then shows the contact
   as "Ask …" in the Support button's place. Every step of this ADR is built.
   - Follow-up, 2026-12-26: web booking with several children now starts on the first,
     with the step open to confirm, as mobile does. While Community channels is off, a
     person's own **Your community** stays open for taking things back (ADR-028 §10); 7b
     had closed it with the rest of the community endpoints.

## Alternatives considered

| Option                                                      | Why rejected                                                                                                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Payer covers the provider's fee as a surcharge              | Banned on consumer cards in the EU and UK and limited in some US states. The provider's fee is only known after the charge, so it is an estimate. |
| Let each organization choose the surcharge where it's legal | More to build and explain, and every academy would need legal advice before switching it on. Can be added later as an add-on if asked for.        |
| Deduct the provider's fee from the tutor's gift             | The tutor would get less than the family sent, which the gift page can't explain at the moment of giving.                                         |
| Add-ons as PostHog flags                                    | Flags are a platform release tool (ADR-034). An owner's choice belongs in the organization's settings, audited, and switchable without us.        |
| Hide the family-pricing section in web only                 | The API would still return family prices to a tutor with `billing.view`. The rule has to hold at the API.                                         |
| Keep Lessons and Earnings tabs, read-only                   | They duplicate pages that are kept up to date, and drift from them.                                                                               |

## Consequences

### Positive

- Every admin list behaves the same way: views, row actions, and a page with the same actions.
- Families pay exactly the price shown, everywhere, and there is no fee setting to get wrong or
  explain.
- Tutors can't see family prices through any page or endpoint.
- Small academies get a simpler product, and larger ones switch on what they use.

### Negative / trade-offs

- The academy bears the provider's fee on every payment and gift.
- Add-on checks add a lookup to the endpoints that add-ons own. The answer is cached per request
  with the organization's settings.
- Removing tabs moves people to other pages. Links from the removed tabs point to those pages.

### Risks

- An endpoint an add-on owns that misses the add-on check would stay reachable when the add-on is
  off. Each add-on gets a test that calls its endpoints with the add-on off and expects 404.
- The migration that switches add-ons on for existing organizations must find "has used it"
  correctly, or an academy loses a feature it uses. It is checked against a production copy in
  the deploy rehearsal.

## References

- Review notes, 2026-12-26 (17 items).
- ADR-026, ADR-030, ADR-031, ADR-033, ADR-034, ADR-035, ADR-037.
