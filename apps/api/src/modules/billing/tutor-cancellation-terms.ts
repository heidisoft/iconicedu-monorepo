import type { PrismaClient } from '@prisma/client';
import type { TutorCancellationTermsValues } from '@iconicedu/shared-types';

type TermsReader = Pick<PrismaClient, 'tutorCancellationTerm'>;

export function cancellationTermsValues(
  row: TutorCancellationTermsValues,
): TutorCancellationTermsValues {
  return {
    lateCancelAllowancePerMonth: row.lateCancelAllowancePerMonth,
    lateMovesCount: row.lateMovesCount,
  };
}

/** The terms staff last approved for a tutor (ADR-020), or null for the offering's. */
export async function readApprovedCancellationTerms(
  reader: TermsReader,
  scope: { orgId: string; tutorProfileId: string },
): Promise<TutorCancellationTermsValues | null> {
  const row = await reader.tutorCancellationTerm.findFirst({
    where: { ...scope, status: 'approved' },
    orderBy: { decidedAt: 'desc' },
  });
  return row ? cancellationTermsValues(row) : null;
}
