import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  TUTOR_OPTION_KEYS,
  isTutorOptionKey,
  isTutorOptionScope,
  type SetTutorOptionRulePayload,
  type TutorOptionSubjectVM,
  type TutorOptionsOrgVM,
  type TutorOptionsTutorVM,
  type TutorOptionValueVM,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  readTutorOptionRows,
  resolveTutorOption,
  rulesInEffect,
} from '@iconicedu/api/lib/tutor-options/tutor-options';
import { AuditService } from '@iconicedu/api/modules/audit/audit.service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOf(value: unknown, name: string) {
  if (typeof value !== 'string' || !UUID.test(value))
    throw new BadRequestException(`Invalid ${name}`);
  return value;
}

/** ADR-032: staff choose what tutors may do themselves; tutors see what they may do. */
@Injectable()
export class TutorOptionsService {
  now = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Looking needs `tutors.options` or `users.view`; changing needs `tutors.options`. */
  private async access(authUserId: string, orgId: string) {
    const access = await loadOrgAccess(authUserId, orgId);
    const canEdit = access.permissions.includes('tutors.options');
    if (!canEdit && !access.permissions.includes('users.view'))
      throw new ForbiddenException(
        'Choose what tutors do themselves permission required',
      );
    return { access, canEdit };
  }

  private async subjects(orgId: string): Promise<TutorOptionSubjectVM[]> {
    return this.prisma.$queryRaw<TutorOptionSubjectVM[]>`
      select subject.id, subject.subject as name
        from public.org_subject_catalog subject
       where subject.org_id = ${orgId}::uuid and subject.deleted_at is null
         and subject.is_active
       order by subject.sort_order, subject.subject
    `;
  }

  /** Subjects a tutor teaches: their rates, their classes, and their profile's subjects. */
  private async tutorSubjects(orgId: string, tutorProfileId: string) {
    return this.prisma.$queryRaw<TutorOptionSubjectVM[]>`
      select subject.id, subject.subject as name
        from public.org_subject_catalog subject
       where subject.org_id = ${orgId}::uuid and subject.deleted_at is null
         and (
           exists (select 1 from public.tutoring_pricing_settings rate
                    where rate.org_id = subject.org_id and rate.subject_id = subject.id
                      and rate.kind = 'tutor_rate'
                      and rate.tutor_profile_id = ${tutorProfileId}::uuid)
           or exists (select 1 from public.tutoring_enrollments enrollment
                       where enrollment.org_id = subject.org_id
                         and enrollment.subject_id = subject.id
                         and enrollment.tutor_profile_id = ${tutorProfileId}::uuid)
           or exists (select 1 from public.educator_profile_subjects taught
                       where taught.org_id = subject.org_id
                         and taught.profile_id = ${tutorProfileId}::uuid
                         and taught.deleted_at is null
                         and lower(btrim(taught.subject)) = lower(btrim(subject.subject)))
         )
       order by subject.sort_order, subject.subject
    `;
  }

  private async requireTutor(orgId: string, tutorProfileId: string) {
    const [tutor] = await this.prisma.$queryRaw<
      Array<{ accountId: string | null; displayName: string | null }>
    >`
      select profile.account_id as "accountId", profile.display_name as "displayName"
        from public.educator_profiles educator
        join public.profiles profile
          on profile.org_id = educator.org_id and profile.id = educator.profile_id
       where educator.org_id = ${orgId}::uuid and educator.profile_id = ${tutorProfileId}::uuid
         and profile.kind = 'educator' and profile.deleted_at is null
       limit 1
    `;
    if (!tutor) throw new NotFoundException('Tutor not found');
    return tutor;
  }

  /** Settings → Tutor options: the academy default and each subject. */
  async getOrg(authUserId: string, rawOrgId: unknown): Promise<TutorOptionsOrgVM> {
    const orgId = uuidOf(rawOrgId, 'orgId');
    const { canEdit } = await this.access(authUserId, orgId);
    const [subjects, rows] = await Promise.all([
      this.subjects(orgId),
      readTutorOptionRows(this.prisma, orgId),
    ]);
    return {
      subjects,
      rules: rulesInEffect(
        rows,
        this.now(),
        (row) => row.scope === 'organization' || row.scope === 'subject',
      ),
      canEdit,
    };
  }

  /** A tutor's admin page: their rules, and what each option comes to. */
  async getTutor(
    authUserId: string,
    rawOrgId: unknown,
    rawTutorProfileId: unknown,
  ): Promise<TutorOptionsTutorVM> {
    const orgId = uuidOf(rawOrgId, 'orgId');
    const tutorProfileId = uuidOf(rawTutorProfileId, 'tutorProfileId');
    const { canEdit } = await this.access(authUserId, orgId);
    await this.requireTutor(orgId, tutorProfileId);
    const now = this.now();
    const [subjects, rows] = await Promise.all([
      this.tutorSubjects(orgId, tutorProfileId),
      readTutorOptionRows(this.prisma, orgId, tutorProfileId),
    ]);
    const values = (subjectId: string | null): TutorOptionValueVM[] =>
      TUTOR_OPTION_KEYS.map((option) =>
        resolveTutorOption(rows, option, { tutorProfileId, subjectId }, now),
      );
    return {
      tutorProfileId,
      subjects,
      rules: rulesInEffect(rows, now),
      overall: values(null),
      bySubject: subjects.map((subject) => ({
        subjectId: subject.id,
        values: values(subject.id),
      })),
      canEdit,
    };
  }

  /** Sets or clears one scope's rule, and records it. */
  async setRule(
    authUserId: string,
    input: SetTutorOptionRulePayload,
  ): Promise<{ ruleId: string }> {
    const orgId = uuidOf(input?.orgId, 'orgId');
    if (!isTutorOptionKey(input.option)) throw new BadRequestException('Unknown option');
    if (!isTutorOptionScope(input.scope)) throw new BadRequestException('Unknown scope');
    if (input.enabled !== null && typeof input.enabled !== 'boolean')
      throw new BadRequestException('Choose on, off, or as above');
    const needsSubject = input.scope === 'subject' || input.scope === 'tutor_subject';
    const needsTutor = input.scope === 'tutor' || input.scope === 'tutor_subject';
    const subjectId = needsSubject ? uuidOf(input.subjectId, 'subjectId') : null;
    const tutorProfileId = needsTutor
      ? uuidOf(input.tutorProfileId, 'tutorProfileId')
      : null;
    if ((!needsSubject && input.subjectId) || (!needsTutor && input.tutorProfileId))
      throw new BadRequestException('That scope takes no subject or tutor');

    const { access, canEdit } = await this.access(authUserId, orgId);
    if (!canEdit)
      throw new ForbiddenException(
        'Choose what tutors do themselves permission required',
      );
    const tutor = tutorProfileId ? await this.requireTutor(orgId, tutorProfileId) : null;
    const subject = subjectId
      ? (await this.subjects(orgId)).find(({ id }) => id === subjectId)
      : null;
    if (subjectId && !subject) throw new NotFoundException('Subject not found');

    return this.prisma.$transaction(async (tx) => {
      const before = await readTutorOptionRows(tx, orgId, tutorProfileId ?? undefined);
      const current = rulesInEffect(before, this.now()).find(
        (rule) =>
          rule.option === input.option &&
          rule.scope === input.scope &&
          rule.subjectId === subjectId &&
          rule.tutorProfileId === tutorProfileId,
      );
      const rule = await tx.tutorOptionRule.create({
        data: {
          orgId,
          option: input.option,
          scope: input.scope,
          subjectId,
          tutorProfileId,
          enabled: input.enabled,
          createdByAccountId: access.accountId,
        },
        select: { id: true },
      });
      await this.audit.record(
        {
          orgId,
          actorAccountId: access.accountId,
          action: 'tutor_options.updated',
          targetType: tutorProfileId ? 'tutor' : subjectId ? 'subject' : 'organization',
          targetId: tutorProfileId ?? subjectId ?? orgId,
          subjectAccountIds: tutor?.accountId ? [tutor.accountId] : [],
          before: { enabled: current ? current.enabled : null },
          after: { enabled: input.enabled },
          details: {
            option: input.option,
            scope: input.scope,
            subjectName: subject?.name ?? null,
            tutorName: tutor?.displayName ?? null,
          },
        },
        tx,
      );
      return { ruleId: rule.id };
    });
  }
}
