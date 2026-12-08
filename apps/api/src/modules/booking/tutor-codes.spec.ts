import { HttpException } from '@nestjs/common';
import {
  generateTutorCode,
  normalizeTutorCode,
  resolveTutorCode,
  TUTOR_CODE_ATTEMPT_LIMIT,
} from './tutor-codes';

function prismaWith(attempts: number, rows: unknown[] = []) {
  const tx = {
    tutorBookingCodeAttempt: {
      create: jest.fn(),
      count: jest.fn().mockResolvedValue(attempts),
    },
    $queryRaw: jest.fn().mockResolvedValue(rows),
  };
  return {
    tx,
    prisma: { $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as never,
  };
}

describe('tutor codes', () => {
  it('normalizes spacing, dashes and case', () => {
    expect(normalizeTutorCode(' abcd-2345 ')).toBe('ABCD2345');
    expect(normalizeTutorCode('abc')).toBeNull();
    expect(normalizeTutorCode('ABCD!2345')).toBeNull();
  });

  it('generates codes without ambiguous characters', () => {
    for (let index = 0; index < 50; index += 1) {
      expect(generateTutorCode()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    }
  });

  it('counts an attempt before looking up, even for a malformed code', async () => {
    const { prisma, tx } = prismaWith(1);
    await expect(
      resolveTutorCode(prisma, {
        orgId: 'org-a',
        accountId: 'guardian-a',
        rawCode: '!!',
      }),
    ).resolves.toBeNull();
    expect(tx.tutorBookingCodeAttempt.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ orgId: 'org-a', accountId: 'guardian-a' }),
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('throttles guessing per account within the organization', async () => {
    const { prisma, tx } = prismaWith(TUTOR_CODE_ATTEMPT_LIMIT + 1);
    const error = await resolveTutorCode(prisma, {
      orgId: 'org-a',
      accountId: 'guardian-a',
      rawCode: 'ABCD2345',
    }).catch((caught) => caught);
    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(429);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('scopes the lookup to the tenant and to unrevoked codes of active tutors', async () => {
    const { prisma, tx } = prismaWith(1, [
      { tutorProfileId: 'tutor-a', displayName: 'Tutor A' },
    ]);
    await expect(
      resolveTutorCode(prisma, {
        orgId: 'org-a',
        accountId: 'guardian-a',
        rawCode: 'abcd2345',
      }),
    ).resolves.toEqual({
      tutorProfileId: 'tutor-a',
      displayName: 'Tutor A',
    });
    const [query, orgId, code] = tx.$queryRaw.mock.calls[0];
    expect([orgId, code]).toEqual(['org-a', 'ABCD2345']);
    expect(query.join('')).toContain('booking_code.revoked_at is null');
    expect(query.join('')).toContain("account.status = 'active'");
  });
});
