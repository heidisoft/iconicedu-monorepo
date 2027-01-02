import type { Prisma } from '@prisma/client';
import { enqueueProfileBillingNotice } from '@iconicedu/api/modules/billing/billing-notice-event';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** ADR-033: tells the tutor a family's gift arrived, once, in the payment's transaction. */
export async function notifyGiftReceived(db: Db, orgId: string, giftId: string) {
  const [gift] = await db.$queryRaw<
    Array<{
      tutorProfileId: string;
      giftMinor: bigint;
      currency: string;
      fromName: string | null;
    }>
  >`
    select gift.tutor_profile_id as "tutorProfileId", gift.gift_minor as "giftMinor", gift.currency,
           coalesce(learner.display_name, giver.display_name) as "fromName"
      from public.tutor_gifts gift
      join public.profiles giver on giver.id = gift.giver_profile_id
      left join public.profiles learner on learner.id = gift.learner_profile_id
     where gift.org_id = ${orgId}::uuid and gift.id = ${giftId}::uuid
  `;
  if (!gift) return;
  await enqueueProfileBillingNotice(db, {
    orgId,
    dedupeKey: `tutor_gift:${giftId}:received`,
    source: { table: 'tutor_gifts', id: giftId },
    notice: {
      verb: 'billing.gift.received',
      recipientProfileIds: [gift.tutorProfileId],
      amountMinor: Number(gift.giftMinor),
      currency: gift.currency,
      giftId,
      giftFor: 'tutor',
      fromName: gift.fromName,
    },
  });
}

/** Tells the parent who sent it, and the child the card was from, that the tutor wrote back. */
export async function notifyGiftThanked(db: Db, orgId: string, giftId: string) {
  const [gift] = await db.$queryRaw<
    Array<{
      giverProfileId: string;
      learnerProfileId: string | null;
      tutorName: string | null;
      note: string | null;
    }>
  >`
    select gift.giver_profile_id as "giverProfileId", gift.learner_profile_id as "learnerProfileId",
           tutor.display_name as "tutorName", gift.thank_you_note as note
      from public.tutor_gifts gift
      join public.profiles tutor on tutor.id = gift.tutor_profile_id
     where gift.org_id = ${orgId}::uuid and gift.id = ${giftId}::uuid
  `;
  if (!gift) return;
  await enqueueProfileBillingNotice(db, {
    orgId,
    dedupeKey: `tutor_gift:${giftId}:thanked`,
    source: { table: 'tutor_gifts', id: giftId },
    notice: {
      verb: 'billing.gift.thanked',
      recipientProfileIds: [gift.giverProfileId, gift.learnerProfileId].filter(
        (id): id is string => Boolean(id),
      ),
      amountMinor: null,
      currency: null,
      giftId,
      giftFor: 'family',
      tutorName: gift.tutorName,
      notePreview: gift.note,
    },
  });
}

/** Tells the tutor the gifts staff just marked as paid to them, as one notice. */
export async function notifyGiftsPassedOn(
  db: Db,
  orgId: string,
  input: {
    tutorProfileId: string;
    giftIds: string[];
    amountMinor: number;
    currency: string;
  },
) {
  const key = [...input.giftIds].sort().join(',');
  await enqueueProfileBillingNotice(db, {
    orgId,
    dedupeKey: `tutor_gift:passed_on:${input.tutorProfileId}:${key}`.slice(0, 900),
    source: { table: 'tutor_gifts', id: input.giftIds[0]! },
    notice: {
      verb: 'billing.gift.passed_on',
      recipientProfileIds: [input.tutorProfileId],
      amountMinor: input.amountMinor,
      currency: input.currency,
      giftFor: 'tutor',
    },
  });
}
