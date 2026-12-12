import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { LessonBillingOutcomeController } from './lesson-billing-outcome.controller';
import { readQuotedLessonBillingOutcome } from './lesson-billing-outcome.reader';
import type { LessonChargesService } from './lesson-charges.service';
import { requireBillingStaff } from './require-billing-staff';

jest.mock('./lesson-billing-outcome.reader');
jest.mock('./require-billing-staff');

const authorize = jest.mocked(requireBillingStaff);
const read = jest.mocked(readQuotedLessonBillingOutcome);
const controller = new LessonBillingOutcomeController(
  {} as PrismaService,
  {} as LessonChargesService,
);
const request = { user: { id: 'user-a' } } as AuthenticatedRequest;
const query = {
  scheduleId: 'schedule-a',
  learnerProfileId: 'learner-a',
  occurrenceKey: '2026-12-15T17:00:00Z',
};

beforeEach(() => jest.resetAllMocks());

it('denies unauthorized staff before reading completion data', async () => {
  authorize.mockRejectedValue(new ForbiddenException());
  await expect(controller.preview(request, 'org-a', query)).rejects.toBeInstanceOf(
    ForbiddenException,
  );
  expect(read).not.toHaveBeenCalled();
});

it('scopes the preview and hides unmatched occurrences', async () => {
  authorize.mockResolvedValue('staff-a');
  read.mockResolvedValue(null);
  await expect(controller.preview(request, 'org-a', query)).rejects.toBeInstanceOf(
    NotFoundException,
  );
  expect(authorize).toHaveBeenCalledWith('user-a', 'org-a', 'billing.view');
  expect(read).toHaveBeenCalledWith(
    expect.anything(),
    { ...query, orgId: 'org-a', occurrenceKey: new Date(query.occurrenceKey) },
    expect.any(Date),
  );
});

it('previews a bounded page of sweep candidates with a shared evaluation time', async () => {
  authorize.mockResolvedValue('staff-a');
  const candidates = Array.from({ length: 21 }, (_, index) => ({
    occurrenceKey: new Date(Date.UTC(2026, 10, index + 1)),
  }));
  const queryRaw = jest.fn().mockResolvedValue(candidates);
  const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
  const sweepController = new LessonBillingOutcomeController(prisma);
  read.mockResolvedValue(null);
  const page = await sweepController.sweep(request, 'org-a', {
    scheduleId: query.scheduleId,
    learnerProfileId: query.learnerProfileId,
  });
  expect(page.results).toHaveLength(20);
  expect(page.nextAfter).toEqual(candidates[19]!.occurrenceKey);
  expect(read).toHaveBeenCalledTimes(20);
  const evaluationTime = read.mock.calls[0]![2];
  expect(read).toHaveBeenLastCalledWith(
    prisma,
    {
      orgId: 'org-a',
      scheduleId: query.scheduleId,
      learnerProfileId: query.learnerProfileId,
      occurrenceKey: candidates[19]!.occurrenceKey,
    },
    evaluationTime,
  );
});
