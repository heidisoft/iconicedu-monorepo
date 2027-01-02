import { randomInt } from 'node:crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { TutorCodeLookupVM } from '@iconicedu/shared-types';
import {
  readTutorOptionRows,
  resolveTutorOption,
} from '@iconicedu/api/lib/tutor-options/tutor-options';

/** A resolved code, with its id for attribution. Only the lookup fields reach families. */
export type ResolvedTutorCode = TutorCodeLookupVM & { codeId: string };

/** No 0/O or 1/I, so a code read aloud or typed from a screenshot resolves reliably. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
/** A tutor's own link is public and names no academy, so its code is longer (ADR-032). */
export const TUTOR_LINK_CODE_LENGTH = 12;
export const TUTOR_CODE_ATTEMPT_LIMIT = 10;
export const TUTOR_CODE_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

export function normalizeTutorCode(raw: string) {
  const code = raw.trim().toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z0-9]{6,12}$/.test(code) ? code : null;
}

export function generateTutorCode(length = CODE_LENGTH) {
  return Array.from(
    { length },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
  ).join('');
}

/**
 * Resolves a shareable tutor code within one organization (SEC-001). Each
 * attempt is counted per account before the lookup, so guessing is throttled
 * whether or not the code exists.
 */
export async function resolveTutorCode(
  prisma: Pick<PrismaClient, '$transaction'>,
  input: { orgId: string; accountId: string; rawCode: string; now?: Date },
): Promise<ResolvedTutorCode | null> {
  const now = input.now ?? new Date();
  return prisma.$transaction(async (tx) => {
    await tx.tutorBookingCodeAttempt.create({
      data: { orgId: input.orgId, accountId: input.accountId, attemptedAt: now },
    });
    const attempts = await tx.tutorBookingCodeAttempt.count({
      where: {
        orgId: input.orgId,
        accountId: input.accountId,
        attemptedAt: { gt: new Date(now.getTime() - TUTOR_CODE_ATTEMPT_WINDOW_MS) },
      },
    });
    if (attempts > TUTOR_CODE_ATTEMPT_LIMIT) {
      throw new HttpException(
        'Too many tutor code attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const code = normalizeTutorCode(input.rawCode);
    if (!code) return null;
    const [tutor] = await tx.$queryRaw<
      Array<ResolvedTutorCode & { issuedBy: 'staff' | 'tutor' }>
    >`
      select profile.id as "tutorProfileId", profile.display_name as "displayName",
             booking_code.id as "codeId", booking_code.issued_by as "issuedBy"
        from public.tutor_booking_codes booking_code
        join public.educator_profiles tutor on tutor.org_id = booking_code.org_id
         and tutor.profile_id = booking_code.tutor_profile_id and tutor.deleted_at is null
        join public.profiles profile on profile.org_id = tutor.org_id and profile.id = tutor.profile_id
         and profile.kind = 'educator' and profile.deleted_at is null
        join public.accounts account on account.org_id = profile.org_id and account.id = profile.account_id
         and account.status = 'active' and account.deleted_at is null
       where booking_code.org_id = ${input.orgId}::uuid and booking_code.code = ${code}
         and booking_code.revoked_at is null
    `;
    if (!tutor) return null;
    // A tutor's own link works only while the academy lets them invite (ADR-032).
    if (tutor.issuedBy === 'tutor') {
      const rows = await readTutorOptionRows(tx, input.orgId, tutor.tutorProfileId);
      const { enabled } = resolveTutorOption(
        rows,
        'invite_families',
        { tutorProfileId: tutor.tutorProfileId, subjectId: null },
        now,
      );
      if (!enabled) return null;
    }
    const { issuedBy: _issuedBy, ...resolved } = tutor;
    return resolved;
  });
}
