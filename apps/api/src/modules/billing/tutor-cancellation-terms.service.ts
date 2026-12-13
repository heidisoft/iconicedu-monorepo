import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  platformFeatureFlagKeys,
  type PendingTutorCancellationTermsVM,
  type TutorCancellationTermsValues,
  type TutorCancellationTermsVM,
} from '@iconicedu/shared-types';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { requireBillingStaff } from './require-billing-staff';
import { cancellationTermsValues } from './tutor-cancellation-terms';

const REQUEST_SOURCE = 'billing-api';

/** Cancellation terms a tutor proposes and the academy approves (ADR-020). */
@Injectable()
export class TutorCancellationTermsService {
  constructor(private readonly prisma: PrismaService) {}

  /** `enable-tutor-cancellation-terms` for the tutor; a test seam. */
  enabled = (profileId: string) =>
    evaluateApiBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableTutorCancellationTerms,
      distinctId: profileId,
    });

  async own(authUserId: string, orgId: string): Promise<TutorCancellationTermsVM> {
    const tutor = await this.requireTutor(authUserId, orgId);
    return this.read(orgId, tutor.profileId);
  }

  /** Asks for new terms; a request still waiting is replaced. */
  async submit(
    authUserId: string,
    orgId: string,
    input: TutorCancellationTermsValues,
  ): Promise<TutorCancellationTermsVM> {
    const tutor = await this.requireTutor(authUserId, orgId);
    const values = cancellationTermsValues(input);
    const now = new Date();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.tutorCancellationTerm.updateMany({
          where: { orgId, tutorProfileId: tutor.profileId, status: 'pending' },
          data: { status: 'replaced', decidedAt: now },
        });
        const row = await tx.tutorCancellationTerm.create({
          data: {
            orgId,
            tutorProfileId: tutor.profileId,
            ...values,
            submittedByAccountId: tutor.accountId,
            submittedAt: now,
          },
        });
        await tx.billingAuditEvent.create({
          data: {
            orgId,
            actorId: tutor.accountId,
            actorKind: 'tutor',
            action: 'tutor_cancellation_terms_submitted',
            targetId: row.id,
            reason: 'Cancellation terms submitted by the tutor',
            requestSource: REQUEST_SOURCE,
            beforeValues: {},
            afterValues: { tutorProfileId: tutor.profileId, ...values },
          },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('Your terms were just sent. Reload to see them.');
      throw error;
    }
    return this.read(orgId, tutor.profileId);
  }

  async listPending(
    authUserId: string,
    orgId: string,
  ): Promise<PendingTutorCancellationTermsVM[]> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.prisma.tutorCancellationTerm.findMany({
      where: { orgId, status: 'pending' },
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    if (!rows.length) return [];
    const tutorIds = rows.map((row) => row.tutorProfileId);
    const [names, approved] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string; name: string }>>`
        select id, display_name as name from public.profiles
         where org_id = ${orgId}::uuid and id = any(${tutorIds}::uuid[])
      `,
      this.prisma.tutorCancellationTerm.findMany({
        where: { orgId, tutorProfileId: { in: tutorIds }, status: 'approved' },
        orderBy: { decidedAt: 'desc' },
      }),
    ]);
    return rows.map((row) => {
      const current = approved.find((item) => item.tutorProfileId === row.tutorProfileId);
      return {
        id: row.id,
        tutorProfileId: row.tutorProfileId,
        tutorDisplayName:
          names.find((name) => name.id === row.tutorProfileId)?.name ?? null,
        submittedAt: row.submittedAt.toISOString(),
        ...cancellationTermsValues(row),
        current: current ? cancellationTermsValues(current) : null,
      };
    });
  }

  async decide(
    authUserId: string,
    orgId: string,
    id: string,
    input: { decision: 'approved' | 'declined'; reason: string },
  ): Promise<{ status: 'approved' | 'declined' }> {
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    const reason = input.reason.trim();
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.tutorCancellationTerm.findFirst({ where: { orgId, id } });
      if (!row) throw new NotFoundException('These cancellation terms were not found');
      // Only a waiting request can be decided, so a replaced one is never approved.
      const { count } = await tx.tutorCancellationTerm.updateMany({
        where: { orgId, id, status: 'pending' },
        data: {
          status: input.decision,
          decidedByAccountId: staffId,
          decidedAt: new Date(),
          decisionReason: reason,
        },
      });
      if (!count)
        throw new ConflictException(
          'These terms were already decided, or the tutor sent new ones. Reload the list.',
        );
      await tx.billingAuditEvent.create({
        data: {
          orgId,
          actorId: staffId,
          actorKind: 'staff',
          action: `tutor_cancellation_terms_${input.decision}`,
          targetId: id,
          reason,
          requestSource: REQUEST_SOURCE,
          beforeValues: { status: 'pending' },
          afterValues: {
            status: input.decision,
            tutorProfileId: row.tutorProfileId,
            ...cancellationTermsValues(row),
          },
        },
      });
      return { status: input.decision };
    });
  }

  private async read(
    orgId: string,
    tutorProfileId: string,
  ): Promise<TutorCancellationTermsVM> {
    const [approved, latest] = await Promise.all([
      this.prisma.tutorCancellationTerm.findFirst({
        where: { orgId, tutorProfileId, status: 'approved' },
        orderBy: { decidedAt: 'desc' },
      }),
      this.prisma.tutorCancellationTerm.findFirst({
        where: { orgId, tutorProfileId, status: { not: 'replaced' } },
        orderBy: { submittedAt: 'desc' },
      }),
    ]);
    return {
      approved: approved?.decidedAt
        ? {
            ...cancellationTermsValues(approved),
            since: approved.decidedAt.toISOString(),
          }
        : null,
      pending:
        latest?.status === 'pending'
          ? {
              ...cancellationTermsValues(latest),
              submittedAt: latest.submittedAt.toISOString(),
            }
          : null,
      declined:
        latest?.status === 'declined' && latest.decidedAt
          ? {
              ...cancellationTermsValues(latest),
              reason: latest.decisionReason ?? '',
              decidedAt: latest.decidedAt.toISOString(),
            }
          : null,
    };
  }

  private async requireTutor(authUserId: string, orgId: string) {
    const tutors = await this.prisma.$queryRaw<
      Array<{ profileId: string; accountId: string }>
    >`
      select profile.id as "profileId", account.id as "accountId"
        from public.accounts account
        join public.profiles profile on profile.org_id = account.org_id and profile.account_id = account.id
        join public.educator_profiles tutor on tutor.org_id = profile.org_id and tutor.profile_id = profile.id
       where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
         and account.status = 'active' and account.deleted_at is null
         and profile.kind = 'educator' and profile.deleted_at is null and tutor.deleted_at is null
       limit 2
    `;
    const [tutor] = tutors;
    if (!tutor || tutors.length !== 1)
      throw new ForbiddenException('Active tutor account required');
    if (!(await this.enabled(tutor.profileId)))
      throw new NotFoundException(
        'Setting your own cancellation terms is not available yet.',
      );
    return tutor;
  }
}
