import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  PublishClassroomPricesPayload,
  RateChangeMovedVM,
} from '@iconicedu/shared-types';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { rateForBaseMinutes } from './base-rate';
import {
  assertRateChangeCanMove,
  movedStart,
  notifyClassroomRateChange,
  readClassroomRateChange,
} from './classroom-rate-change';
import { assertFamilyPricingCurrency } from './family-currency';
import { readClassroomSubjectId, readSubjectBaseMinutes } from './tutor-rate-bounds';
import { parsePricingDate } from './tutoring-pricing-reader';

type Tx = Prisma.TransactionClient;

function requireDate(date: string) {
  try {
    return parsePricingDate(date);
  } catch {
    throw new BadRequestException('Invalid pricing effective date');
  }
}

/** The lesson length a class's tutor rate is for: its booking's, else its subject's. */
async function classBaseMinutes(tx: Tx, orgId: string, classroomId: string) {
  const [booked] = await tx.$queryRaw<Array<{ baseMinutes: number | null }>>`
    select (policy_snapshot ->> 'baseMinutes')::int as "baseMinutes"
      from public.tutoring_enrollments
     where org_id = ${orgId}::uuid and classroom_id = ${classroomId}::uuid
       and policy_snapshot ->> 'baseMinutes' is not null
     order by (status = 'active') desc, created_at desc
     limit 1
  `;
  if (booked?.baseMinutes) return booked.baseMinutes;
  const subjectId = await readClassroomSubjectId(tx, orgId, classroomId);
  return readSubjectBaseMinutes(tx, orgId, subjectId, new Date());
}

/**
 * ADR-042 §2, ADR-043 §6: saves what the tutor is paid and the families pay in a class,
 * or for one student in it. The caller has checked who is asking. All of it starts
 * together, on the date the families' notice allows.
 */
export async function saveClassroomPrices(
  tx: Tx,
  input: PublishClassroomPricesPayload & {
    orgId: string;
    actorId: string;
    classroomId: string;
  },
): Promise<{ ids: string[] } & RateChangeMovedVM> {
  const {
    orgId,
    actorId,
    classroomId,
    learnerProfileId = null,
    familyPrices = [],
  } = input;
  const effectiveFrom = requireDate(input.effectiveFrom);
  const reason = input.reason.trim();
  if (new Set(familyPrices.map((price) => price.currency)).size !== familyPrices.length)
    throw new BadRequestException('Enter one family price for each currency');
  if (!familyPrices.length && !input.tutorPay)
    throw new BadRequestException('Enter what the tutor is paid or the family pays');
  for (const price of familyPrices)
    if (price.amountMinor)
      await assertFamilyPricingCurrency(tx, orgId, price.currency, new Date());
  const [classroom] = await tx.$queryRaw<Array<{ hasStudent: boolean }>>`
          select (${learnerProfileId}::uuid is null or exists (
                   select 1 from public.learning_space_participants member
                     join public.profiles child
                       on child.org_id = member.org_id and child.id = member.profile_id
                      and child.kind = 'child'
                    where member.org_id = space.org_id and member.learning_space_id = space.id
                      and member.profile_id = ${learnerProfileId}::uuid
                      and member.deleted_at is null)) as "hasStudent"
            from public.learning_spaces space
           where space.org_id = ${orgId}::uuid and space.id = ${classroomId}::uuid
             and space.status = 'active'
             and space.deleted_at is null and space.archived_at is null
        `;
  if (!classroom) throw new BadRequestException('Active classroom required');
  if (!classroom.hasStudent)
    throw new BadRequestException('This student is not in the classroom');
  const prices = [
    ...familyPrices.map((price) => ({
      kind: 'classroom_family_price' as const,
      currency: price.currency,
      amount: price.amountMinor,
    })),
    ...(input.tutorPay
      ? [
          {
            kind: 'classroom_rate' as const,
            currency: input.tutorPay.currency,
            // Typed per hour, stored for the class's base lesson length.
            amount: input.tutorPay.amountMinor
              ? rateForBaseMinutes(
                  input.tutorPay.amountMinor,
                  await classBaseMinutes(tx, orgId, classroomId),
                )
              : 0,
          },
        ]
      : []),
  ];
  const [main, ...alongside] = prices;
  const change = await readClassroomRateChange(
    tx,
    {
      orgId,
      classroomId,
      learnerProfileId,
      ...main!,
      alongside,
      effectiveFrom: input.effectiveFrom,
    },
    new Date(),
  );
  assertRateChangeCanMove(change);
  const moved = movedStart(change);
  const ids: string[] = [];
  for (const { kind, currency, amount } of prices) {
    const setting = await tx.tutoringPricingSetting.create({
      data: {
        orgId,
        kind,
        classroomId,
        learnerProfileId,
        currency,
        amount,
        effectiveFrom: moved.effectiveFrom
          ? parsePricingDate(moved.effectiveFrom)
          : effectiveFrom,
      },
      select: { id: true },
    });
    ids.push(setting.id);
    await recordBillingAudit(tx, {
      orgId,
      actorId,
      actorKind: 'staff',
      action: 'classroom_pricing_override_published',
      targetId: setting.id,
      reason,
      requestSource: 'billing-api',
      beforeValues: {},
      afterValues: {
        classroomId,
        learnerProfileId,
        kind,
        currency,
        amount,
        effectiveFrom: moved.effectiveFrom ?? input.effectiveFrom,
        ...(moved.effectiveFrom ? { requestedFrom: input.effectiveFrom } : {}),
        // The reason is also the record of what was agreed with the tutor.
        tutorAgreement: kind === 'classroom_rate' ? reason : null,
      },
    });
  }
  await notifyClassroomRateChange(tx, orgId, ids[0]!, classroomId, change);
  return { ids, ...moved };
}
