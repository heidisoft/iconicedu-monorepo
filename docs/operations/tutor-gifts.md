# Gifts To Tutors

**Last Updated:** 2026-12-24

Families send a tutor a card and a gift through the academy, and the tutor writes back with a thank-you
note ([ADR-033](../decisions/033-gifts-to-tutors-through-the-academy.md)). No one's phone number or
address is ever shared. Migration: `20261227150000_tutor_gifts.sql`. API:
`apps/api/src/modules/gifts`. Web: `apps/web/app/(app)/[orgSlug]/gifts` and the staff panel under
**Admin → Billing → Tutor earnings**.

## Switching It On

1. Turn on the PostHog flag `enable-tutor-gifts` for the people who should see it. It defaults to off,
   and the API refuses gift options, new gifts and thank-you notes while it is off. Web, mobile and the
   API all read PostHog, locally too ([ADR-034](../decisions/034-one-feature-flag-mechanism-posthog-only.md));
   to try it locally, turn it on in the PostHog Development project.
2. The academy needs online payments set up on its own Stripe account ([ADR-030](../decisions/030-in-page-payments-on-the-academys-own-stripe.md)).
3. In **Admin → Billing → Tutor earnings → Gifts to tutors**, check the settings (staff with
   `billing.settings`). Gifts are on by default once the flag is on. Before turning them on, check how
   local tax rules treat gifts paid with pay.

| Setting           | Default     | Notes                                                      |
| ----------------- | ----------- | ---------------------------------------------------------- |
| Families may send | On          | The academy's own switch, under the flag.                  |
| Suggested amounts | 10, 25, 50  | One to six amounts in the academy's billing currency.      |
| Smallest, largest | 5 to 500    | A custom amount must fall in this range.                   |
| Processing fee    | 2.9% + 0.30 | Added by the family, so the tutor receives the whole gift. |

## Moments

Families can send a gift at any time. A moment adds an invitation on the gift page for its dates (at
most 62 days), and suggests a matching card. Staff pick a suggestion (Christmas, Sinhala and Tamil New
Year, Vesak, Diwali, Eid, Teachers' Day, End of term) or type a title, then set this year's dates.
Dates are in the academy's billing time zone.

## What Families And Tutors See

- **Parents** (`/{org}/gifts`) see the tutors who teach their children in an active classroom. They pick
  an amount, a card and who it is from (the family or one child), write a message, and pay the gift plus
  the fee in the in-page checkout. They see their cards and the tutors' notes.
- **Children** see the cards sent in their name and the notes that come back, without a send option.
- **Tutors** (`/{org}/gifts?tab=received`) see paid cards and the gift amount, never the fee. They reply
  once with a thank-you note. They're told when gifts go out with their pay.
- Cards and notes with an email, a phone number, a social handle or a messaging app name are refused, and
  the form says so as the person types.

Notifications: `billing.gift.received` (to the tutor), `billing.gift.thanked` (to the parent and the
child) and `billing.gift.passed_on` (to the tutor, one per tutor with the total).

## Passing Gifts On

The panel lists what each tutor is owed and every paid gift not yet passed on. Pay the total with the
tutor's next payout (staff with `billing.close`), then tick the gifts and choose **Mark passed on**,
with a note such as the transfer reference. Tutors are notified, and the action is in the billing audit
log (`gifts_passed_on`). Gifts never appear in tutor earnings, margins or the lesson ledger.

## Checking A Gift

```sql
select id, status, gift_minor, fee_minor, stripe_session_id, paid_at, thanked_at, passed_on_at
from public.tutor_gifts
where org_id = '<org id>'
order by created_at desc
limit 20;
```

- `open` with no `paid_at`: the family didn't finish paying. After 31 minutes it is treated as expired and
  never shown to the tutor.
- A paid Stripe session with an `open` gift: check `payment_provider_events` for the webhook. A payment
  whose amount, currency or account doesn't match the gift is refused and left for staff.
- The amount, the people, the card and the Stripe account can't change once written. A note is written
  once, and passed-on is set once (database trigger).

## Refunds

Refund a gift in the academy's Stripe dashboard. The gift row is not yet updated from Stripe. If the gift
has not been passed on, leave it unticked and add a note in the payout.
