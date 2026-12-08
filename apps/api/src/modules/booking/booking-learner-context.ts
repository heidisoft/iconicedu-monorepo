import { ForbiddenException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

interface LearnerScope {
  authUserId: string;
  orgId: string;
  learnerProfileId: string;
}

interface LearnerRow {
  guardianAccountId: string;
  familyId: string;
  gradeId: string | null;
}

/**
 * Resolves a guardian's billing-eligible families for a learner in the requested
 * tenant. Learner (child) accounts never qualify, even for themselves.
 */
export async function readBookingLearnerContext(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  scope: LearnerScope,
) {
  const rows = await prisma.$queryRaw<LearnerRow[]>`
    select guardian.id as "guardianAccountId", family.id as "familyId", grade.grade_id as "gradeId"
    from public.accounts guardian
    join public.family_links link on link.org_id = guardian.org_id
      and link.guardian_account_id = guardian.id and link.deleted_at is null
      and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
    join public.families family on family.org_id = link.org_id
      and family.id = link.family_id and family.deleted_at is null
    join public.accounts learner on learner.org_id = link.org_id
      and learner.id = link.child_account_id and learner.deleted_at is null
      and learner.status in ('active', 'invited')
    join public.profiles profile on profile.org_id = learner.org_id
      and profile.account_id = learner.id and profile.kind = 'child' and profile.deleted_at is null
    join public.child_profiles child on child.org_id = profile.org_id
      and child.profile_id = profile.id and child.deleted_at is null
    left join public.child_profile_grade_level grade on grade.org_id = child.org_id
      and grade.profile_id = child.profile_id and grade.deleted_at is null
    where guardian.org_id = ${scope.orgId}::uuid and guardian.auth_user_id = ${scope.authUserId}::uuid
      and guardian.status = 'active' and guardian.deleted_at is null
      and exists (
        select 1 from public.profiles guardian_profile
         where guardian_profile.org_id = guardian.org_id
           and guardian_profile.account_id = guardian.id
           and guardian_profile.kind = 'guardian' and guardian_profile.deleted_at is null
      )
      and learner.id <> guardian.id
      and child.profile_id = ${scope.learnerProfileId}::uuid
    order by family.id
  `;

  const [learner] = rows;
  if (!learner) throw new ForbiddenException('Booking access required for this learner');

  const billingFamilyIds = Array.from(new Set(rows.map((row) => row.familyId)));
  const gradeId = learner.gradeId?.trim();
  const { guardianAccountId } = learner;
  return gradeId
    ? { status: 'ready' as const, gradeId, billingFamilyIds, guardianAccountId }
    : { status: 'grade_required' as const, billingFamilyIds, guardianAccountId };
}

/**
 * TASK-033: the learner's grade and billing-eligible families when staff book on
 * a family's behalf. Staff authorization is checked by the caller.
 */
export async function readStaffBookingLearnerContext(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  scope: { orgId: string; learnerProfileId: string },
) {
  const rows = await prisma.$queryRaw<
    Array<{ familyId: string; gradeId: string | null }>
  >`
    select distinct family.id as "familyId", grade.grade_id as "gradeId"
      from public.profiles profile
      join public.child_profiles child on child.org_id = profile.org_id
       and child.profile_id = profile.id and child.deleted_at is null
      join public.family_links link on link.org_id = profile.org_id
       and link.child_account_id = profile.account_id and link.deleted_at is null
       and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
      join public.accounts guardian on guardian.org_id = link.org_id
       and guardian.id = link.guardian_account_id and guardian.deleted_at is null
       and guardian.status = 'active' and guardian.id <> profile.account_id
      join public.families family on family.org_id = link.org_id
       and family.id = link.family_id and family.deleted_at is null
      left join public.child_profile_grade_level grade on grade.org_id = child.org_id
       and grade.profile_id = child.profile_id and grade.deleted_at is null
     where profile.org_id = ${scope.orgId}::uuid and profile.id = ${scope.learnerProfileId}::uuid
       and profile.kind = 'child' and profile.deleted_at is null
     order by family.id
  `;
  if (!rows.length)
    throw new ForbiddenException('This learner has no family with a billing guardian.');
  const billingFamilyIds = Array.from(new Set(rows.map((row) => row.familyId)));
  const gradeId = rows[0]!.gradeId?.trim();
  return gradeId
    ? { status: 'ready' as const, gradeId, billingFamilyIds }
    : { status: 'grade_required' as const, billingFamilyIds };
}
