import type { PrismaClient } from '@prisma/client';
import { assertTutorRateWithinBounds } from './tutor-rate-bounds';

type PricingWriter = Pick<PrismaClient['tutoringPricingSetting'], 'updateMany'>;

interface ApprovalInput {
  orgId: string;
  settingId: string;
  approvedAt: Date;
}

interface StaffApprovalInput extends ApprovalInput {
  staffActorId: string;
  reason: string;
  requestSource: string;
}

/** The caller supplies a staff identity that has already been authorized for billing. */
export async function approveTutorRateWithAudit(
  prisma: Pick<PrismaClient, '$transaction'>,
  input: StaffApprovalInput,
) {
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
        subjectId: true,
        currency: true,
        effectiveFrom: true,
        amount: true,
      },
    });
    if (!pending) return 'unchanged';
    await assertTutorRateWithinBounds(tx.tutoringRateBound, pending);
    const outcome = await approvePendingTutorRate(tx.tutoringPricingSetting, input);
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
          beforeValues: { approvedAt: null },
          afterValues: { approvedAt: input.approvedAt.toISOString() },
        },
      });
    }
    return outcome;
  });
}

/**
 * Transitions a pending rate once. The caller must authorize billing staff and
 * supply the server timestamp. Pass a transaction delegate when recording the audit entry.
 */
export async function approvePendingTutorRate(
  writer: PricingWriter,
  { orgId, settingId, approvedAt }: ApprovalInput,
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
    data: { approvedAt },
  });
  return result.count === 1 ? 'approved' : 'unchanged';
}
