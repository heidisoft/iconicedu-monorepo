import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The signed-in tutor acting on their own behalf (ADR-032). */
export interface TutorAccount {
  tutorProfileId: string;
  accountId: string;
  displayName: string | null;
}

/** The active tutor behind the request, or 403. */
export async function requireTutorAccount(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  authUserId: string,
  orgId: string,
): Promise<TutorAccount> {
  if (!UUID.test(orgId)) throw new BadRequestException('Invalid orgId');
  const [tutor] = await db.$queryRaw<TutorAccount[]>`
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
