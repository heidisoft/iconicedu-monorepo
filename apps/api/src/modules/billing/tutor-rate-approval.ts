import type { PrismaClient } from '@prisma/client';
import type { RateChangeMovedVM } from '@iconicedu/shared-types';
import {
  assertRateChangeCanMove,
  movedStart,
  notifyClassroomRateChange,
  readClassroomRateChange,
} from './classroom-rate-change';
import { assertTutorRateWithinBounds } from './tutor-rate-bounds';
import { parsePricingDate } from './tutoring-pricing-reader';

type PricingWriter = Pick<PrismaClient['tutoringPricingSetting'], 'updateMany'>;

interface ApprovalInput {
  orgId: string;
  settingId: string;
  approvedAt: Date;
  /** Set when the start moved so the family gets its price notice (#369). */
  effectiveFrom?: Date;
}

interface StaffApprovalInput extends ApprovalInput {
  staffActorId: string;
  reason: string;
  requestSource: string;
}

/**
 * The caller supplies a staff identity that has already been authorized for
 * billing. Approving a classroom rate that raises an enrolled family's price
 * moves its start to the notice date and tells the family (#369).
 */
export async function approveTutorRateWithAudit(
  prisma: Pick<PrismaClient, '$transaction'>,
  input: Omit<StaffApprovalInput, 'effectiveFrom'>,
): Promise<{ status: 'approved' | 'unchanged' } & RateChangeMovedVM> {
  const reason = input.reason.trim();
  const requestSource = input.requestSource.trim();
  if (!reason || !requestSource)
    throw new RangeError('Approval reason and source are required');

  return prisma.$transaction(async (tx) => {
    const pending = await tx.tutoringPricingSetting.findFirst({
      where: {
        id: input.settingId,
        orgId: input.orgId,
        kind: { in: ['tutor_rate', 'tutor_classroom_rate'] },
        approvedAt: null,
      },
      select: {
        orgId: true,
        kind: true,
        classroomId: true,
        tutorProfileId: true,
        subjectId: true,
        currency: true,
        effectiveFrom: true,
        amount: true,
      },
    });
    if (!pending) return { status: 'unchanged' };
    const { kind, classroomId, tutorProfileId, ...rate } = pending;
    const change =
      kind === 'tutor_classroom_rate' && classroomId
        ? await readClassroomRateChange(
            tx,
            {
              id: input.settingId,
              orgId: input.orgId,
              kind,
              classroomId,
              tutorProfileId,
              currency: pending.currency,
              amount: pending.amount,
              effectiveFrom: pending.effectiveFrom.toISOString().slice(0, 10),
            },
            input.approvedAt,
          )
        : null;
    assertRateChangeCanMove(change);
    const moved = movedStart(change);
    const effectiveFrom = moved.effectiveFrom
      ? parsePricingDate(moved.effectiveFrom)
      : pending.effectiveFrom;
    await assertTutorRateWithinBounds(tx.tutoringRateBound, { ...rate, effectiveFrom });
    const outcome = await approvePendingTutorRate(tx.tutoringPricingSetting, {
      orgId: input.orgId,
      settingId: input.settingId,
      approvedAt: input.approvedAt,
      ...(moved.effectiveFrom ? { effectiveFrom } : {}),
    });
    if (outcome === 'approved') {
      await tx.billingAuditEvent.create({
        data: {
          orgId: input.orgId,
          actorKind: 'staff',
          actorId: input.staffActorId,
          action: 'tutor_rate_approved',
          targetId: input.settingId,
          reason,
          requestSource,
          beforeValues: {
            approvedAt: null,
            ...(change && moved.effectiveFrom
              ? { effectiveFrom: change.requestedFrom }
              : {}),
          },
          afterValues: { approvedAt: input.approvedAt.toISOString(), ...moved },
        },
      });
      if (classroomId) {
        await notifyClassroomRateChange(
          tx,
          input.orgId,
          input.settingId,
          classroomId,
          pending.currency,
          change,
        );
      }
      return { status: outcome, ...moved };
    }
    return { status: outcome };
  });
}

/**
 * Transitions a pending rate once. The caller must authorize billing staff and
 * supply the server timestamp. Pass a transaction delegate when recording the audit entry.
 */
export async function approvePendingTutorRate(
  writer: PricingWriter,
  { orgId, settingId, approvedAt, effectiveFrom }: ApprovalInput,
): Promise<'approved' | 'unchanged'> {
  if (!Number.isFinite(approvedAt.getTime())) {
    throw new RangeError('Invalid tutor rate approval timestamp');
  }
  const result = await writer.updateMany({
    where: {
      orgId,
      id: settingId,
      kind: { in: ['tutor_rate', 'tutor_classroom_rate'] },
      approvedAt: null,
      createdAt: { lte: approvedAt },
    },
    data: { approvedAt, ...(effectiveFrom ? { effectiveFrom } : {}) },
  });
  return result.count === 1 ? 'approved' : 'unchanged';
}
