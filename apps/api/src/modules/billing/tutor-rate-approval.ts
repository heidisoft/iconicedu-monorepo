import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { RateChangeMovedVM } from '@iconicedu/shared-types';
import {
  assertRateChangeCanMove,
  movedStart,
  notifyClassroomRateChange,
  readClassroomRateChange,
} from './classroom-rate-change';
import {
  assertTutorRateWithinBounds,
  readClassroomSubjectId,
  readSubjectBaseMinutes,
} from './tutor-rate-bounds';
import { notifyTutorRateDecided } from './tutor-rate-notices';
import { parsePricingDate } from './tutoring-pricing-reader';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

type PricingWriter = Pick<PrismaClient['tutoringPricingSetting'], 'updateMany'>;

/** A rate a tutor asked for that staff have neither approved nor declined. */
export const PENDING_TUTOR_RATE = {
  kind: { in: ['tutor_rate', 'tutor_classroom_rate'] },
  approvedAt: null,
  declinedAt: null,
};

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
        ...PENDING_TUTOR_RATE,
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
    const subjectId = classroomId
      ? await readClassroomSubjectId(tx, input.orgId, classroomId)
      : rate.subjectId;
    await assertTutorRateWithinBounds(tx.tutoringRateBound, {
      ...rate,
      subjectId,
      effectiveFrom,
      baseMinutes: await readSubjectBaseMinutes(
        tx,
        input.orgId,
        subjectId,
        effectiveFrom,
      ),
    });
    const outcome = await approvePendingTutorRate(tx.tutoringPricingSetting, {
      orgId: input.orgId,
      settingId: input.settingId,
      approvedAt: input.approvedAt,
      ...(moved.effectiveFrom ? { effectiveFrom } : {}),
    });
    if (outcome === 'approved') {
      await recordBillingAudit(tx, {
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
      });
      if (classroomId) {
        await notifyClassroomRateChange(
          tx,
          input.orgId,
          input.settingId,
          classroomId,
          change,
        );
      }
      await notifyTutorRateDecided(tx, input.orgId, input.settingId, 'approved');
      return { status: outcome, ...moved };
    }
    return { status: outcome };
  });
}

/** Declines a waiting rate and tells the tutor why. The caller authorizes billing staff. */
export async function declineTutorRateWithAudit(
  prisma: Pick<PrismaClient, '$transaction'>,
  input: {
    orgId: string;
    settingId: string;
    staffActorId: string;
    reason: string;
    requestSource: string;
    declinedAt: Date;
  },
): Promise<{ status: 'declined' }> {
  const { orgId, settingId, declinedAt } = input;
  const reason = input.reason.trim();
  if (!reason) throw new RangeError('Decline reason is required');
  return prisma.$transaction(async (tx) => {
    // Only a waiting rate can be declined, so one already in force is never undone.
    const { count } = await tx.tutoringPricingSetting.updateMany({
      where: { orgId, id: settingId, ...PENDING_TUTOR_RATE },
      data: { declinedAt, declineReason: reason },
    });
    if (!count) {
      const rate = await tx.tutoringPricingSetting.findFirst({
        where: { orgId, id: settingId, kind: PENDING_TUTOR_RATE.kind },
        select: { id: true },
      });
      if (!rate) throw new NotFoundException('This rate was not found');
      throw new ConflictException(
        'This rate was already approved or declined. Reload the list.',
      );
    }
    await recordBillingAudit(tx, {
      orgId,
      actorKind: 'staff',
      actorId: input.staffActorId,
      action: 'tutor_rate_declined',
      targetId: settingId,
      reason,
      requestSource: input.requestSource,
      beforeValues: { declinedAt: null },
      afterValues: { declinedAt: declinedAt.toISOString() },
    });
    await notifyTutorRateDecided(tx, orgId, settingId, 'declined');
    return { status: 'declined' };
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
      ...PENDING_TUTOR_RATE,
      createdAt: { lte: approvedAt },
    },
    data: { approvedAt, ...(effectiveFrom ? { effectiveFrom } : {}) },
  });
  return result.count === 1 ? 'approved' : 'unchanged';
}
