import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  TUTOR_OPTION_KEYS,
  TUTOR_OPTIONS,
  isTutorOptionKey,
  parseTutorOptionSettings,
  tutorOptionHasSettings,
  tutorOptionTakesScope,
  isTutorOptionScope,
  type SetTutorOptionRulePayload,
  type TutorOptionSubjectVM,
  type TutorOptionsOrgVM,
  type TutorOptionsTutorVM,
  type TutorOptionValueVM,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { holdsPermissionOn } from '@iconicedu/api/lib/auth/team-access';
import {
  latestRuleAtScope,
  readTutorOptionRows,
  readTutorSubjects,
  resolveExtraLessonsSettings,
  resolveOfferClassesSettings,
  resolveTutorOption,
  rulesInEffect,
} from '@iconicedu/api/lib/tutor-options/tutor-options';
import { AuditService } from '@iconicedu/api/modules/audit/audit.service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type { Prisma } from '@prisma/client';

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

  /**
   * Looking needs `tutors.options` or `users.view`; changing needs `tutors.options`. One
   * tutor's options are also open to a team that looks after them (ADR-037); the
   * academy's defaults are not.
   */
  private async access(authUserId: string, orgId: string, tutorProfileId?: string) {
    const access = await loadOrgAccess(authUserId, orgId);
    const canEdit = access.permissions.includes('tutors.options');
    const mayLook =
      canEdit ||
      access.permissions.includes('users.view') ||
      (!!tutorProfileId &&
        (await holdsPermissionOn(authUserId, access, 'users.view', { tutorProfileId })));
    if (!mayLook)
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
      extraLessons: resolveExtraLessonsSettings(
        rows.filter((row) => row.scope === 'organization'),
        { tutorProfileId: '', subjectId: null },
        this.now(),
      ),
      offerClasses: resolveOfferClassesSettings(
        rows.filter((row) => row.scope === 'organization'),
        { tutorProfileId: '', subjectId: null },
        this.now(),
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
    const { canEdit } = await this.access(authUserId, orgId, tutorProfileId);
    await this.requireTutor(orgId, tutorProfileId);
    const now = this.now();
    const [subjects, rows] = await Promise.all([
      readTutorSubjects(this.prisma, orgId, tutorProfileId),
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
    if (!tutorOptionTakesScope(input.option, input.scope))
      throw new BadRequestException(
        `${TUTOR_OPTIONS[input.option].label} is set for the academy or a tutor, not a subject.`,
      );
    if (
      input.enabled !== undefined &&
      input.enabled !== null &&
      typeof input.enabled !== 'boolean'
    )
      throw new BadRequestException('Choose on, off, or as above');
    // Extra lessons (§3) and new class offers (§7) have settings.
    let settings: Record<string, unknown> | undefined;
    if (input.settings !== undefined) {
      if (!tutorOptionHasSettings(input.option))
        throw new BadRequestException(
          `${TUTOR_OPTIONS[input.option].label} has no settings.`,
        );
      const parsed = parseTutorOptionSettings(input.option, input.settings);
      if (parsed.error) throw new BadRequestException(parsed.error);
      settings = parsed.settings;
    }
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
      const current = latestRuleAtScope(
        before,
        input.option,
        input.scope,
        { subjectId, tutorProfileId },
        this.now(),
      );
      // Switching the option keeps the scope's settings; saving settings keeps its switch.
      const nextSettings = settings ?? current?.settings ?? {};
      // Omitted: saving settings leaves the switch as it is now.
      const enabled =
        input.enabled === undefined ? (current?.enabled ?? null) : input.enabled;
      if (input.enabled === undefined && settings === undefined)
        throw new BadRequestException('Nothing to change');
      const rule = await tx.tutorOptionRule.create({
        data: {
          orgId,
          option: input.option,
          scope: input.scope,
          subjectId,
          tutorProfileId,
          enabled,
          settings: nextSettings as Prisma.InputJsonValue,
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
          before: {
            enabled: current ? current.enabled : null,
            ...(tutorOptionHasSettings(input.option)
              ? { settings: current?.settings ?? {} }
              : {}),
          },
          after: {
            enabled,
            ...(tutorOptionHasSettings(input.option) ? { settings: nextSettings } : {}),
          },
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
