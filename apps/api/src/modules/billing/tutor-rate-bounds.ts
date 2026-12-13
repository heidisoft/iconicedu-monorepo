import { BadRequestException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

type RateBoundsReader = Pick<PrismaClient['tutoringRateBound'], 'findFirst'>;

export async function assertTutorRateWithinBounds(
  reader: RateBoundsReader,
  rate: {
    orgId: string;
    subjectId?: string | null;
    currency: string;
    effectiveFrom: Date;
    amount: number;
  },
) {
  const read = (subjectId: string | null) =>
    reader.findFirst({
      where: {
        orgId: rate.orgId,
        subjectId,
        currency: rate.currency,
        effectiveFrom: { lte: rate.effectiveFrom },
      },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        minimum: true,
        maximum: true,
        allowTutorSubmission: true,
        requireStaffApproval: true,
      },
    });
  const bounds = rate.subjectId
    ? ((await read(rate.subjectId)) ?? (await read(null)))
    : await read(null);
  if (bounds && (rate.amount < bounds.minimum || rate.amount > bounds.maximum)) {
    throw new BadRequestException('Tutor rate is outside the configured bounds');
  }
  return bounds;
}
