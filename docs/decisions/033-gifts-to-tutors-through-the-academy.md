# ADR-033 — Gifts to tutors through the academy, paid out with the tutor's pay

**Date:** 2026-12-24
**Status:** Proposed

**Superseded in part (2026-12-26).** [ADR-040](040-admin-polish-no-extra-fees-and-org-add-ons.md) §6 removes the gift processing fee: a family pays the gift amount, the tutor is owed all of it, and the academy bears the provider's fee. §8 makes gifts an add-on an organization switches on.

Builds on [ADR-030](030-in-page-payments-on-the-academys-own-stripe.md) (families pay on the academy's
own Stripe account) and [ADR-006](006-private-message-safeguarding.md) (safeguarding in private
messages). Runbook: [Gifts To Tutors](../operations/tutor-gifts.md).

---

## Context

During classes, parents have asked tutors for a personal phone number or home address so they can send
a gift, especially around Christmas. Lessons are affordable, and many families, Sri Lankan families in
particular, feel a personal bond with their child's tutor and want to show it. Other cultures do the
same around their own festivals and at the end of a school year.

Sharing personal contact details breaks the academy's safeguarding rules. Contact moves off the
platform, staff can no longer see it, and both the tutor and the family are exposed. Saying "no" without
offering another way leaves families feeling refused, and some will swap numbers anyway.

So the product needs a warm, personal way to thank a tutor that never needs a phone number or an
address.

## Decision

1. **Money goes through the academy and out with the tutor's pay.** The family pays on the academy's
   own Stripe account, the same in-page Checkout used for lessons (ADR-030). The academy holds the gift
   and passes it on in full with the tutor's next payout. Staff mark which gifts went out, and the
   tutor is notified. The platform takes nothing.
2. **The family adds the processing fee.** The checkout shows the gift, a processing fee
   (`round(gift × basis points / 10000) + fixed`, 2.9% + 30¢ by default, set per academy) and the total.
   The tutor receives 100% of the gift, and the academy pays no fee on it.
3. **Gifts can be sent at any time, with seasonal prompts.** Staff add _moments_ (Christmas, Sinhala and
   Tamil New Year, Vesak, Diwali, Eid, Teachers' Day, end of term), each with dates and an invitation.
   During a moment the gift page shows the invitation and suggests a matching card. The academy can turn
   gifting off completely.
4. **A gift is a card.** The family picks a card design and writes a message, from the parent or signed
   by one of their children. The tutor opens the card in the app and replies once with a thank-you note.
   The note goes to the parent and the child, in the app and in their notifications.
5. **Contact details are never shared.** Neither side ever sees the other's phone number, email or
   address. Cards and notes that contain an email, a phone number (eight or more digits), a social handle
   or a messaging app name are refused (`findContactDetails` in `@iconicedu/utils`), and the form says so
   while the person types. This catches slips; it is not meant to stop someone set on getting round it.
   Staff can see every card and note.
6. **Gifts are not lesson money.** Gifts live in their own table (`tutor_gifts`), not in the lesson
   ledger. They never become lesson credit, never count as tutor earnings or margin, and are excluded
   from lesson refunds.
7. **Only the family's own tutors can be thanked.** A parent may send a gift only to a tutor who
   currently teaches one of their children in an active classroom. Tutors see the gift amount, never the
   fee.
8. **The feature is behind a flag.** `enable-tutor-gifts` defaults to off. Web hides the nav entry, the
   page and the staff panel. The API refuses gift options, new gifts and thank-you notes while it is off.
   Reading existing cards, staff settings, passing gifts on, and webhook settlement keep working, so
   switching the flag off strands nothing.
   **As built (2026-12-26).** The flag was removed before release, because nothing here was live yet. Gifts are governed by the academy's own **Families may send** setting.

## Alternatives considered

| Option                                                    | Why rejected                                                                                                                                                                               |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pay the tutor directly (Stripe Connect account per tutor) | ADR-030 removed Connect. Every tutor would need KYC onboarding, and many are paid in another currency or by bank transfer outside Stripe. Passing the gift on with pay reuses what exists. |
| Third-party gift cards or a gift marketplace              | They need the tutor's email or address, add a vendor and its fees, are often not usable in Sri Lanka, and lose the personal card and reply.                                                |
| Seasonal-only gifting (e.g. December)                     | Families thank tutors at many different times (exam results, festivals, end of term). Moments give the seasonal warmth without blocking the rest of the year.                              |
| Physical gifts sent to the academy office and passed on   | The academy has no office for most tutors. It adds handling and liability, and still invites requests for addresses.                                                                       |
| The academy absorbs the processing fee                    | Lessons are priced tightly. A fee on every gift would quietly cost the academy money on something that isn't income.                                                                       |
| Let tutors share contact details if both sides agree      | Breaks the safeguarding rules for minors that the rest of the product enforces (ADR-006).                                                                                                  |

## Consequences

### Positive

- Families have a warm, visible way to say thank you, and tutors get a card and the whole gift.
- Requests for phone numbers and addresses have a clear, kind answer: "send it through the app".
- Staff see every gift, card and note, and every settings change is in the billing audit log.
- It reuses existing pieces: academy Stripe Checkout, the webhook pipeline, billing notices and payout
  recording.

### Negative / trade-offs

- The academy briefly holds money owed to tutors and must remember to pass it on. The staff panel lists
  what each tutor is owed until it is marked passed on.
- Stripe's processing fee is estimated from the academy's settings. If the real fee differs (for
  example an international card), the academy carries the difference.
- The academy's webhook doesn't subscribe to session-expired events, so a gift whose checkout is never
  finished stays `open`. It is treated as expired after 31 minutes, and never shown to the tutor.

### Risks

- **Tax and employment.** In some countries a gift paid through an employer or contractor counts as
  income. The academy should check local rules before turning gifting on. The staff panel and runbook say
  so.
- **Pressure on families.** Seasonal prompts could make families feel they must give. The copy invites
  and never reminds. There are no nudges, no amount leaderboards, and tutors never see who didn't give.
- **Refunds.** Refunding a gift is done by staff in Stripe for now. The gift row is not updated
  automatically (follow-up).

## Follow-ups

- Mobile: the same gift page and thank-you form in the Expo app (web first).
- Link a gift to the payout it went out with from the payout form (the API already accepts `payoutId`).
- Record gift refunds from Stripe's `charge.refunded` event.

## References

- Migration `supabase/migrations/20261227150000_tutor_gifts.sql`, pgTAP `supabase/tests/tutor_gifts.test.sql`
- API `apps/api/src/modules/gifts`, settlement `apps/api/src/modules/payments/verified-tutor-gift.ts`
- Contract `packages/shared-types/src/vm/tutor-gifts.ts`
- Web `apps/web/app/(app)/[orgSlug]/gifts`, staff panel `apps/web/app/(app)/[orgSlug]/admin/billing/gifts-admin-panel.tsx`
