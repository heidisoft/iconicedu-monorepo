import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PastDueService } from '@iconicedu/api/modules/billing/past-due.service';
import type { EnrollmentChangesService } from './enrollment-changes.service';
import { PastDueEnforcementService } from './past-due-enforcement.service';

function setup() {
  const calls: string[] = [];
  const changes = {
    classroomToday: jest.fn().mockResolvedValue('2027-01-11'),
    apply: jest.fn(async (_u, _t, _o, _e, input: { kind: string }) => {
      calls.push(`change:${input.kind}`);
      return { changeId: `change-${input.kind}`, preview: {}, refundRequestId: null };
    }),
  };
  const pastDue = {
    decide: jest.fn(async (_u, _o, _e, input: { decision: string }) => {
      calls.push(`decide:${input.decision}`);
      return { enrollmentId: 'e1', decision: input.decision, status: 'x' };
    }),
  };
  const service = new PastDueEnforcementService(
    changes as unknown as EnrollmentChangesService,
    pastDue as unknown as PastDueService,
  );
  return { service, changes, pastDue, calls };
}

describe('past-due enforcement (TASK-017)', () => {
  it('pauses the lessons in the schedule before marking the classroom paused', async () => {
    const { service, changes, calls } = setup();
    await expect(
      service.enforce('user', 'token', 'org', 'e1', {
        decision: 'pause',
        reason: 'Unpaid after grace',
        resumeOn: '2027-02-01',
        operationKey: 'past-due:abc123',
      }),
    ).resolves.toEqual({
      enrollmentId: 'e1',
      decision: 'pause',
      status: 'paused',
      changeId: 'change-pause',
    });
    // Classroom changes need an active classroom, so the schedule moves first.
    expect(calls).toEqual(['change:pause', 'decide:pause']);
    expect(changes.apply).toHaveBeenCalledWith('user', 'token', 'org', 'e1', {
      kind: 'pause',
      effectiveFrom: '2027-01-11',
      resumeOn: '2027-02-01',
      reason: 'Unpaid after grace',
      operationKey: 'past-due:abc123:pause',
    });
  });

  it('needs a resume date after today to pause', async () => {
    const { service, changes } = setup();
    await expect(
      service.enforce('user', 'token', 'org', 'e1', {
        decision: 'pause',
        reason: 'Unpaid',
        resumeOn: '2027-01-11',
        operationKey: 'past-due:abc123',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(changes.apply).not.toHaveBeenCalled();
  });

  it('marks the classroom active before putting its paused lessons back', async () => {
    const { service, calls } = setup();
    await expect(
      service.enforce('user', 'token', 'org', 'e1', {
        decision: 'release',
        reason: 'Paid in full',
        operationKey: 'past-due:def456',
      }),
    ).resolves.toMatchObject({ status: 'active', changeId: 'change-resume' });
    expect(calls).toEqual(['decide:release', 'change:resume']);
  });

  it('releases a classroom that was paused by status only, with nothing to put back', async () => {
    const { service, changes } = setup();
    changes.apply.mockRejectedValueOnce(
      new ConflictException({ code: 'not_paused', message: 'Not paused' }),
    );
    await expect(
      service.enforce('user', 'token', 'org', 'e1', {
        decision: 'release',
        reason: 'Paid in full',
        operationKey: 'past-due:def456',
      }),
    ).resolves.toMatchObject({ status: 'active', changeId: null });
  });

  it('surfaces any other refusal to put lessons back', async () => {
    const { service, changes } = setup();
    changes.apply.mockRejectedValueOnce(
      new ConflictException({ code: 'slot_taken', message: 'Taken' }),
    );
    await expect(
      service.enforce('user', 'token', 'org', 'e1', {
        decision: 'release',
        reason: 'Paid in full',
        operationKey: 'past-due:def456',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
