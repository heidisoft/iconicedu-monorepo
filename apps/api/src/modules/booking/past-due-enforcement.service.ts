import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type {
  EnforcePastDueDecisionPayload,
  EnforcePastDueDecisionResultVM,
} from '@iconicedu/shared-types';
import { PastDueService } from '@iconicedu/api/modules/billing/past-due.service';
import { EnrollmentChangesService } from './enrollment-changes.service';

/**
 * TASK-017: a past-due decision to pause or release a classroom takes effect
 * in the schedule, not only on the classroom's status.
 *
 * - **Pause** applies a dated classroom pause from today until `resumeOn`
 *   (TASK-016): the lessons are cancelled, their reserved credit is released
 *   and the family is told. Then the classroom is marked `paused`, which stops
 *   its top-ups and refuses the learner at join.
 * - **Release** marks the classroom `active` again, then puts the paused
 *   lessons back from today. A classroom paused before this existed (status
 *   only) has no lessons to put back.
 *
 * Classroom changes run only on an active classroom, so the order matters.
 * Each step is idempotent by operation key, so a failed request can be retried
 * with the same key.
 */
@Injectable()
export class PastDueEnforcementService {
  constructor(
    private readonly changes: EnrollmentChangesService,
    private readonly pastDue: PastDueService,
  ) {}

  async enforce(
    authUserId: string,
    accessToken: string,
    orgId: string,
    enrollmentId: string,
    input: EnforcePastDueDecisionPayload,
  ): Promise<EnforcePastDueDecisionResultVM> {
    const reason = input.reason.trim();
    if (reason.length < 3)
      throw new BadRequestException('Give a reason for the decision.');
    const today = await this.changes.classroomToday(orgId, enrollmentId);
    if (input.decision === 'pause') {
      if (!input.resumeOn || input.resumeOn <= today)
        throw new BadRequestException('Choose the date lessons resume, after today.');
      const change = await this.changes.apply(
        authUserId,
        accessToken,
        orgId,
        enrollmentId,
        {
          kind: 'pause',
          effectiveFrom: today,
          resumeOn: input.resumeOn,
          reason,
          operationKey: `${input.operationKey}:pause`,
        },
      );
      await this.pastDue.decide(authUserId, orgId, enrollmentId, {
        decision: 'pause',
        reason,
      });
      return {
        enrollmentId,
        decision: 'pause',
        status: 'paused',
        changeId: change.changeId,
      };
    }
    await this.pastDue.decide(authUserId, orgId, enrollmentId, {
      decision: 'release',
      reason,
    });
    let changeId: string | null = null;
    try {
      const change = await this.changes.apply(
        authUserId,
        accessToken,
        orgId,
        enrollmentId,
        {
          kind: 'resume',
          effectiveFrom: today,
          reason,
          operationKey: `${input.operationKey}:resume`,
        },
      );
      changeId = change.changeId;
    } catch (error) {
      if (!isRefusal(error, ['not_paused', 'no_lessons_affected'])) throw error;
    }
    return { enrollmentId, decision: 'release', status: 'active', changeId };
  }
}

function isRefusal(error: unknown, codes: string[]) {
  if (!(error instanceof ConflictException)) return false;
  const body = error.getResponse() as { code?: string };
  return typeof body === 'object' && codes.includes(body.code ?? '');
}
