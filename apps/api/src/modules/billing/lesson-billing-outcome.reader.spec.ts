import { readQuotedLessonBillingOutcome } from './lesson-billing-outcome.reader';
import { expandRecurringEvents } from '@iconicedu/live-sessions-core';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({}),
}));
jest.mock('@iconicedu/live-sessions-core', () => ({
  buildClassSchedulesByIds: jest.fn().mockResolvedValue([]),
  expandRecurringEvents: jest.fn(),
}));

const scope = {
  orgId: 'org-a',
  scheduleId: 'schedule-a',
  learnerProfileId: 'learner-a',
  occurrenceKey: new Date('2026-12-15T17:00:00Z'),
};
const now = new Date('2026-12-15T18:02:00Z');
const endAt = new Date('2026-12-15T18:00:00Z');

function reader() {
  const query = jest.fn();
  const findMany = jest.fn();
  const prisma = {
    $queryRaw: query,
    classSessionCompletion: { findMany },
  } as unknown as Parameters<typeof readQuotedLessonBillingOutcome>[0];
  return { prisma, query, findMany };
}

it('does not classify or read completions for an unmatched occurrence', async () => {
  const { prisma, query, findMany } = reader();
  query.mockResolvedValue([]);
  await expect(readQuotedLessonBillingOutcome(prisma, scope, now)).resolves.toBeNull();
  expect(findMany).not.toHaveBeenCalled();
});

it('uses only the enrolled learner and tutor completions in the requested tenant', async () => {
  const { prisma, query, findMany } = reader();
  query.mockResolvedValue([
    {
      enrollmentId: 'enrollment-a',
      tutorProfileId: 'tutor-a',
      billingStartDate: new Date('2026-12-01'),
      billingDate: '2026-12-15',
      endAt,
      scheduledMinutes: 60,
    },
  ]);
  jest
    .mocked(expandRecurringEvents)
    .mockReturnValue([
      { startAt: scope.occurrenceKey.toISOString(), endAt: endAt.toISOString() },
    ] as ReturnType<typeof expandRecurringEvents>);
  findMany.mockResolvedValue([
    { status: 'disputed', resolvedAt: null, verifiedMinutes: null },
  ]);
  await expect(readQuotedLessonBillingOutcome(prisma, scope, now)).resolves.toEqual({
    enrollmentId: 'enrollment-a',
    outcome: { status: 'on_hold' },
  });
  expect(findMany).toHaveBeenCalledWith({
    where: {
      orgId: scope.orgId,
      scheduleId: scope.scheduleId,
      occurrenceKey: scope.occurrenceKey,
      profileId: { in: ['learner-a', 'tutor-a'] },
      deletedAt: null,
    },
    select: { status: true, resolvedAt: true, verifiedMinutes: true },
  });
  findMany.mockClear();
  jest.mocked(expandRecurringEvents).mockReturnValue([]);
  await expect(readQuotedLessonBillingOutcome(prisma, scope, now)).resolves.toBeNull();
  expect(findMany).not.toHaveBeenCalled();
});
