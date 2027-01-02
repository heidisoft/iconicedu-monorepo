# Tutor Invitation Links

**Last Updated:** 2026-12-24

A tutor's own link, `/t/<code>`, that brings a new family through sign-up into **Book a class**
narrowed to that tutor ([ADR-032](../decisions/032-tutor-self-service-switched-on-by-scope.md) §2,
Phase 3 of the [plan](../../plan/feature-tutor-self-service-1.md)). There is no new sign-up or booking
workflow: the link is a tutor code, and everything after it is the normal booking flow.

Migration: `20261227120000_tutor_invitation_links.sql`. API: `apps/api/src/modules/booking/tutor-invites.*`
and `tutor-codes.ts`. Contract: `packages/shared-types/src/payloads/tutor-invites.ts`.

## Turning It On

The **Invite families** tutor option is off by standard. Turn it on for every tutor under Admin →
Settings → **Tutor options**, or for one tutor on their admin page, **Self-service** tab
([Tutor Options](tutor-options.md)). It can't be set by subject.

Turning it off stops the tutor's link at once without revoking it, so turning it on again brings the
same link back.

## What The Tutor Does

**Teaching → Invite** (web and mobile):

- **Create link** issues a 12-character code, unique across academies. One link per tutor.
- **Copy link** and **Share** (web), or **Share link** with the phone's share sheet (mobile).
- **New link** replaces the link; the old one stops at once.
- **Turn off link** revokes it. A tutor can always do this, even after the academy turns the option off.
- The tab shows how many families booked through the tutor's links.

The app sends no email and shows no QR code; the tutor shares the link themselves.

## What A Family Sees

- **Not signed in:** the tutor's name, subjects and academy, and **Sign up and pick a time**. The
  continue step keeps the code in the `iconic_tutor_link` cookie (one day, readable by the page,
  since the code isn't secret) and opens the academy's sign-up. When a guardian finishes onboarding,
  Book a class opens with the code applied and the cookie is cleared.
- **Signed in:** a link to the academy's Book a class with `?tutor=<code>`. The book page's own access
  rules apply, so someone who isn't a member of that academy can't book there.
- **A link that's revoked, replaced, switched off, or whose tutor left:** "This invitation link isn't
  available. Ask the tutor for a new one."

In Book a class, if the code stops working between the link and the search, the flow shows every
tutor instead and leaves the code in the code field. Mobile Book a class reads a `tutor` parameter the
same way; opening `/t/` links in the app waits for app links (TASK-017, pull request #310).

## Attribution

The hold and the enrollment record `tutor_code_id` when the code belongs to the tutor being booked.
Tutor links don't earn the parent referral reward. "Families booked" counts distinct billing families
with an enrollment booked through any of the tutor's tutor-issued codes.

## Staff

On the tutor's admin page, **Self-service** tab: staff with `users.view` see the tutor's link and the
families count; staff with `tutors.options` can also turn the link off. Each issue, replacement and
revocation is in the audit log as `tutor_link.issued` or `tutor_link.revoked`.

## Limits

- The public lookup isn't rate-limited, like the parent referral lookup; 12-character codes make
  guessing impractical.
- `t` is a reserved workspace address, so no academy can sit behind `/t/`.
- Staff-issued tutor codes are unchanged: short, per academy, typed into Book a class, rate-limited.

## Checking It

- Database: `pnpm test:db supabase/tests/tutor_invitation_links.test.sql`.
- API: against a local database, `LEDGER_TEST_DATABASE_URL=… npx jest --runInBand` with
  `src/modules/booking/tutor-invites.db.spec.ts` and `booking-holds.db.spec.ts`.
- Web: `app/(marketing)/t/[code]/`, `app/(app)/[orgSlug]/teaching/invite-panel.test.tsx`,
  `components/admin/tutor-invite-link.test.tsx`, `app/(app)/[orgSlug]/book/booking-flow.test.tsx`.
- Mobile: `app/(app)/teaching/teaching-screen.test.tsx` and `app/(app)/billing/billing-screens.test.tsx`.
