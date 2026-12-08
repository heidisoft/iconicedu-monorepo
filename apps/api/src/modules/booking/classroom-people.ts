import type { PrismaClient } from '@prisma/client';
import type { ParticipantRowInput } from '@iconicedu/api/modules/schedules/dto';

export interface ClassroomEnrollmentRef {
  orgId: string;
  tutorProfileId: string;
  learnerProfileId: string;
  billingFamilyId: string;
  payingGuardianAccountId: string | null;
}

export interface ClassroomPeople {
  tutor: ParticipantRowInput;
  learner: ParticipantRowInput;
  /** Every guardian linked to the learner in the billing family, the paying one first. */
  guardians: ParticipantRowInput[];
}

/**
 * Who belongs in a booked classroom: the tutor, the learner, and every guardian
 * linked to the learner in the billing family. Provisioning and member sync
 * both use this, so a classroom's members always follow one rule.
 */
export async function readClassroomPeople(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  enrollment: ClassroomEnrollmentRef,
): Promise<ClassroomPeople> {
  const people = await prisma.$queryRaw<
    Array<{
      profileId: string;
      accountId: string;
      role: 'educator' | 'child' | 'guardian';
      displayName: string | null;
      avatarUrl: string | null;
      themeKey: string | null;
    }>
  >`
    select profile.id as "profileId", profile.account_id as "accountId",
           case when profile.id = ${enrollment.tutorProfileId}::uuid then 'educator'
                when profile.id = ${enrollment.learnerProfileId}::uuid then 'child'
                else 'guardian' end as role,
           profile.display_name as "displayName", profile.avatar_url as "avatarUrl",
           profile.ui_theme_key as "themeKey"
      from public.profiles profile
     where profile.org_id = ${enrollment.orgId}::uuid and profile.deleted_at is null
       and (
         profile.id = any(${[enrollment.tutorProfileId, enrollment.learnerProfileId]}::uuid[])
         or (profile.kind = 'guardian' and profile.account_id in (
           select link.guardian_account_id
             from public.family_links link
             join public.profiles learner
               on learner.org_id = link.org_id and learner.account_id = link.child_account_id
            where link.org_id = ${enrollment.orgId}::uuid
              and link.family_id = ${enrollment.billingFamilyId}::uuid
              and link.deleted_at is null
              and learner.id = ${enrollment.learnerProfileId}::uuid
         ))
       )
  `;
  const toParticipant = (person: (typeof people)[number]): ParticipantRowInput => ({
    profileId: person.profileId,
    kind: person.role,
    displayName: person.displayName,
    avatarUrl: person.avatarUrl,
    themeKey: person.themeKey,
  });
  const tutor = people.find((row) => row.role === 'educator');
  const learner = people.find((row) => row.role === 'child');
  if (!tutor || !learner) throw new Error('The tutor or learner profile is missing');
  const guardians = people
    .filter((row) => row.role === 'guardian')
    .sort(
      (a, b) =>
        Number(b.accountId === enrollment.payingGuardianAccountId) -
          Number(a.accountId === enrollment.payingGuardianAccountId) ||
        a.profileId.localeCompare(b.profileId),
    )
    .map(toParticipant);
  return { tutor: toParticipant(tutor), learner: toParticipant(learner), guardians };
}
