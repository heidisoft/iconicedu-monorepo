import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  isTutorLinkCode,
  type MyTutorInviteVM,
  type StaffTutorInviteVM,
  type TutorInviteLinkVM,
  type TutorLinkLandingVM,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { holdsPermissionOn } from '@iconicedu/api/lib/auth/team-access';
import {
  readTutorOptionRows,
  readTutorSubjects,
  requireTutorOption,
  resolveTutorOption,
} from '@iconicedu/api/lib/tutor-options/tutor-options';
import { AuditService } from '@iconicedu/api/modules/audit/audit.service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { generateTutorCode, TUTOR_LINK_CODE_LENGTH } from './tutor-codes';

type Db = Prisma.TransactionClient | PrismaService;

interface Tutor {
  tutorProfileId: string;
  accountId: string;
  displayName: string | null;
}

const UNAVAILABLE = 'This invitation link isn’t available. Ask the tutor for a new one.';

/**
 * ADR-032 Phase 3: a tutor's own invitation link. The link is a tutor-issued
 * tutor code, so Book a class narrows to the tutor and keeps every check. One
 * active link per tutor; a new one revokes the old. Issuing needs
 * `invite_families`; turning a link off never does.
 */
@Injectable()
export class TutorInvitesService {
  now = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async mine(authUserId: string, orgId: string): Promise<MyTutorInviteVM> {
    const tutor = await this.requireSelf(authUserId, orgId);
    const [allowed, link, familiesBooked] = await Promise.all([
      this.allowed(this.prisma, orgId, tutor.tutorProfileId),
      this.activeLink(this.prisma, orgId, tutor.tutorProfileId),
      this.familiesBooked(orgId, tutor.tutorProfileId),
    ]);
    return { allowed, link, familiesBooked };
  }

  /** Issues a new link, revoking the tutor's current one. */
  async issue(authUserId: string, orgId: string): Promise<MyTutorInviteVM> {
    const tutor = await this.requireSelf(authUserId, orgId);
    const now = this.now();
    await requireTutorOption(
      this.prisma,
      orgId,
      { tutorProfileId: tutor.tutorProfileId, subjectId: null },
      'invite_families',
      now,
    );
    // Codes are never reused, so retry the rare collision with a fresh code.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const replaced = await this.revokeActive(tx, orgId, tutor.tutorProfileId, now);
          const created = await tx.tutorBookingCode.create({
            data: {
              orgId,
              tutorProfileId: tutor.tutorProfileId,
              code: generateTutorCode(TUTOR_LINK_CODE_LENGTH),
              issuedBy: 'tutor',
              createdByAccountId: tutor.accountId,
              createdAt: now,
            },
            select: { id: true },
          });
          await this.record(tx, orgId, tutor, tutor.accountId, 'tutor_link.issued', {
            codeId: created.id,
            replacedCodeId: replaced,
          });
        });
        return this.mine(authUserId, orgId);
      } catch (error) {
        if (
          !(
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
          )
        )
          throw error;
      }
    }
    throw new ConflictException('Could not create a link. Try again.');
  }

  /** Turns the tutor's link off. Allowed whatever the academy's setting. */
  async revokeMine(authUserId: string, orgId: string): Promise<MyTutorInviteVM> {
    const tutor = await this.requireSelf(authUserId, orgId);
    await this.prisma.$transaction(async (tx) => {
      const revoked = await this.revokeActive(
        tx,
        orgId,
        tutor.tutorProfileId,
        this.now(),
      );
      if (revoked)
        await this.record(tx, orgId, tutor, tutor.accountId, 'tutor_link.revoked', {
          codeId: revoked,
        });
    });
    return this.mine(authUserId, orgId);
  }

  /**
   * A tutor's link on their admin page: `users.view` to look (the role, or a team that
   * looks after the tutor, ADR-037), `tutors.options` to stop it.
   */
  async forStaff(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
  ): Promise<StaffTutorInviteVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    const canRevoke = access.permissions.includes('tutors.options');
    if (
      !canRevoke &&
      !access.permissions.includes('users.view') &&
      !(await holdsPermissionOn(authUserId, access, 'users.view', { tutorProfileId }))
    )
      throw new ForbiddenException('View people permission required');
    await this.requireTutor(orgId, tutorProfileId);
    const [link, familiesBooked] = await Promise.all([
      this.activeLink(this.prisma, orgId, tutorProfileId),
      this.familiesBooked(orgId, tutorProfileId),
    ]);
    return { link, familiesBooked, canRevoke };
  }

  async revokeForStaff(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
  ): Promise<StaffTutorInviteVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes('tutors.options'))
      throw new ForbiddenException(
        'Choose what tutors do themselves permission required',
      );
    const tutor = await this.requireTutor(orgId, tutorProfileId);
    await this.prisma.$transaction(async (tx) => {
      const revoked = await this.revokeActive(tx, orgId, tutorProfileId, this.now());
      if (revoked)
        await this.record(tx, orgId, tutor, access.accountId, 'tutor_link.revoked', {
          codeId: revoked,
        });
    });
    return this.forStaff(authUserId, orgId, tutorProfileId);
  }

  /**
   * What `/t/<code>` shows, without signing in. Only a tutor's own, active code
   * of an active tutor whose academy still lets them invite.
   */
  async landing(rawCode: string): Promise<TutorLinkLandingVM> {
    const code = rawCode.trim().toUpperCase();
    if (!isTutorLinkCode(code)) throw new NotFoundException(UNAVAILABLE);
    const [found] = await this.prisma.$queryRaw<
      Array<{
        orgId: string;
        orgSlug: string;
        orgName: string;
        tutorProfileId: string;
        tutorName: string | null;
      }>
    >`
      select booking_code.org_id as "orgId", org.slug as "orgSlug", org.name as "orgName",
             profile.id as "tutorProfileId", profile.display_name as "tutorName"
        from public.tutor_booking_codes booking_code
        join public.orgs org on org.id = booking_code.org_id
        join public.educator_profiles tutor on tutor.org_id = booking_code.org_id
         and tutor.profile_id = booking_code.tutor_profile_id and tutor.deleted_at is null
        join public.profiles profile on profile.org_id = tutor.org_id
         and profile.id = tutor.profile_id and profile.kind = 'educator'
         and profile.deleted_at is null
        join public.accounts account on account.org_id = profile.org_id
         and account.id = profile.account_id and account.status = 'active'
         and account.deleted_at is null
       where booking_code.code = ${code} and booking_code.issued_by = 'tutor'
         and booking_code.revoked_at is null
    `;
    if (!found || !(await this.allowed(this.prisma, found.orgId, found.tutorProfileId)))
      throw new NotFoundException(UNAVAILABLE);
    const subjects = await readTutorSubjects(
      this.prisma,
      found.orgId,
      found.tutorProfileId,
    );
    return {
      tutorName: found.tutorName?.trim() || 'Your tutor',
      subjects: subjects.map(({ name }) => name),
      orgSlug: found.orgSlug,
      orgName: found.orgName,
    };
  }

  private async allowed(db: Db, orgId: string, tutorProfileId: string) {
    const rows = await readTutorOptionRows(db, orgId, tutorProfileId);
    return resolveTutorOption(
      rows,
      'invite_families',
      { tutorProfileId, subjectId: null },
      this.now(),
    ).enabled;
  }

  private async activeLink(
    db: Db,
    orgId: string,
    tutorProfileId: string,
  ): Promise<TutorInviteLinkVM | null> {
    const row = await db.tutorBookingCode.findFirst({
      where: { orgId, tutorProfileId, issuedBy: 'tutor', revokedAt: null },
      select: { id: true, code: true, createdAt: true },
    });
    return row
      ? { codeId: row.id, code: row.code, issuedAt: row.createdAt.toISOString() }
      : null;
  }

  private async familiesBooked(orgId: string, tutorProfileId: string) {
    const [row] = await this.prisma.$queryRaw<Array<{ families: number }>>`
      select count(distinct enrollment.billing_family_id)::int as families
        from public.tutoring_enrollments enrollment
        join public.tutor_booking_codes booking_code
          on booking_code.org_id = enrollment.org_id
         and booking_code.id = enrollment.tutor_code_id
       where enrollment.org_id = ${orgId}::uuid
         and booking_code.tutor_profile_id = ${tutorProfileId}::uuid
         and booking_code.issued_by = 'tutor'
    `;
    return row?.families ?? 0;
  }

  /** Revokes the tutor's active link, if any, and returns its id. */
  private async revokeActive(
    tx: Prisma.TransactionClient,
    orgId: string,
    tutorProfileId: string,
    now: Date,
  ) {
    const [revoked] = await tx.$queryRaw<Array<{ id: string }>>`
      update public.tutor_booking_codes set revoked_at = greatest(${now}, created_at)
       where org_id = ${orgId}::uuid and tutor_profile_id = ${tutorProfileId}::uuid
         and issued_by = 'tutor' and revoked_at is null
      returning id
    `;
    return revoked?.id ?? null;
  }

  private record(
    tx: Prisma.TransactionClient,
    orgId: string,
    tutor: Tutor,
    actorAccountId: string,
    action: 'tutor_link.issued' | 'tutor_link.revoked',
    details: Record<string, unknown>,
  ) {
    return this.audit.record(
      {
        orgId,
        actorAccountId,
        action,
        targetType: 'tutor',
        targetId: tutor.tutorProfileId,
        subjectAccountIds: [tutor.accountId],
        details: { ...details, tutorName: tutor.displayName },
      },
      tx,
    );
  }

  /** The caller as an active tutor of this academy. */
  private async requireSelf(authUserId: string, orgId: string): Promise<Tutor> {
    const [tutor] = await this.prisma.$queryRaw<Tutor[]>`
      select profile.id as "tutorProfileId", account.id as "accountId",
             profile.display_name as "displayName"
        from public.accounts account
        join public.profiles profile on profile.org_id = account.org_id
         and profile.account_id = account.id and profile.kind = 'educator'
         and profile.deleted_at is null
        join public.educator_profiles educator on educator.org_id = profile.org_id
         and educator.profile_id = profile.id and educator.deleted_at is null
       where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
         and account.status = 'active' and account.deleted_at is null
       limit 1
    `;
    if (!tutor) throw new ForbiddenException('Active tutor account required');
    return tutor;
  }

  private async requireTutor(orgId: string, tutorProfileId: string): Promise<Tutor> {
    const [tutor] = await this.prisma.$queryRaw<Tutor[]>`
      select profile.id as "tutorProfileId", profile.account_id as "accountId",
             profile.display_name as "displayName"
        from public.educator_profiles educator
        join public.profiles profile on profile.org_id = educator.org_id
         and profile.id = educator.profile_id and profile.deleted_at is null
       where educator.org_id = ${orgId}::uuid and educator.profile_id = ${tutorProfileId}::uuid
         and educator.deleted_at is null
    `;
    if (!tutor) throw new NotFoundException('Tutor not found');
    return tutor;
  }
}
