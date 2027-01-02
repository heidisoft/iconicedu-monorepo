import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { requireAdminAccount } from '@iconicedu/api/lib/auth/require-admin-account';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { generateTutorCode } from './tutor-codes';

/** Staff-managed inputs to slot search: closures and tutor codes (TASK-002, SEC-001). */
@Injectable()
export class BookingAdminService {
  constructor(private readonly prisma: PrismaService) {}

  async createClosure(
    authUserId: string,
    orgId: string,
    input: { startsAt: string; endsAt: string; reason: string },
  ) {
    const { accountId } = await requireAdminAccount(
      authUserId,
      orgId,
      'classrooms.schedule',
    );
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    if (!Number.isFinite(startsAt.getTime()) || !(endsAt > startsAt)) {
      throw new BadRequestException('A closure needs a start before its end');
    }
    return this.prisma.orgClosure.create({
      data: {
        orgId,
        startsAt,
        endsAt,
        reason: input.reason.trim(),
        createdByAccountId: accountId,
      },
      select: { id: true, startsAt: true, endsAt: true, reason: true },
    });
  }

  async cancelClosure(authUserId: string, orgId: string, closureId: string) {
    await requireAdminAccount(authUserId, orgId, 'classrooms.schedule');
    const result = await this.prisma.orgClosure.updateMany({
      where: { orgId, id: closureId, cancelledAt: null },
      data: { cancelledAt: new Date() },
    });
    return { status: result.count ? ('cancelled' as const) : ('unchanged' as const) };
  }

  async issueTutorCode(authUserId: string, orgId: string, tutorProfileId: string) {
    const { accountId } = await requireAdminAccount(
      authUserId,
      orgId,
      'classrooms.create',
    );
    const [tutor] = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select tutor.profile_id as id from public.educator_profiles tutor
        join public.profiles profile on profile.org_id = tutor.org_id and profile.id = tutor.profile_id
       where tutor.org_id = ${orgId}::uuid and tutor.profile_id = ${tutorProfileId}::uuid
         and tutor.deleted_at is null and profile.deleted_at is null
    `;
    if (!tutor) throw new NotFoundException('Tutor not found');
    // Codes are never reused, so retry the rare collision with a fresh code.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await this.prisma.tutorBookingCode.create({
          data: {
            orgId,
            tutorProfileId,
            code: generateTutorCode(),
            createdByAccountId: accountId,
          },
          select: { id: true, code: true, tutorProfileId: true, createdAt: true },
        });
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
    throw new ConflictException('Could not issue a unique tutor code. Try again.');
  }

  async revokeTutorCode(authUserId: string, orgId: string, codeId: string) {
    await requireAdminAccount(authUserId, orgId, 'classrooms.create');
    const result = await this.prisma.tutorBookingCode.updateMany({
      where: { orgId, id: codeId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { status: result.count ? ('revoked' as const) : ('unchanged' as const) };
  }
}
