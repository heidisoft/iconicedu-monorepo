import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { JoinCoverageService } from './join-coverage.service';

describe('classroom pause at join', () => {
  it('refuses a paused classroom for its learner and still permits staff', async () => {
    const service = new JoinCoverageService({
      $queryRaw: jest.fn().mockResolvedValue([{ status: 'paused' }]),
    } as unknown as PrismaService);
    const input = { orgId: 'org', channelId: 'channel', profileId: 'learner' };
    await expect(
      service.assertLearnerMayJoin({ ...input, profileKind: 'child' }),
    ).rejects.toMatchObject({ response: { code: 'classroom_paused' } });
    await expect(
      service.assertLearnerMayJoin({ ...input, profileKind: 'staff' }),
    ).resolves.toBeUndefined();
  });
});
