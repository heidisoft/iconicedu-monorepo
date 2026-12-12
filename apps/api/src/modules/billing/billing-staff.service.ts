import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';

interface BillingStaffChange {
  granted: boolean;
  reason?: string | null;
}

/** Recorded in the billing audit log when the owner gives no reason. */
export const DEFAULT_BILLING_ACCESS_REASON = 'Changed in Roles & permissions';

@Injectable()
export class BillingStaffService {
  constructor(private readonly prisma: PrismaService) {}

  private async requireOwner(
    db: Pick<Prisma.TransactionClient, '$queryRaw'>,
    authUserId: string,
    orgId: string,
  ) {
    const [owner] = await db.$queryRaw<Array<{ id: string }>>`
      select account.id from public.accounts account
      join public.user_roles role on role.org_id = account.org_id and role.account_id = account.id
      where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
        and account.status = 'active' and account.deleted_at is null
        and role.role_key = 'owner' and role.deleted_at is null
    `;
    if (!owner) throw new ForbiddenException('Organization owner permission required');
    return owner;
  }

  async list(authUserId: string, orgId: string) {
    await this.requireOwner(this.prisma, authUserId, orgId);
    const grants = await this.prisma.orgBillingStaff.findMany({
      where: { orgId },
      select: { accountId: true },
    });
    return { accountIds: grants.map(({ accountId }) => accountId) };
  }

  async change(
    authUserId: string,
    orgId: string,
    accountId: string,
    input: BillingStaffChange,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const owner = await this.requireOwner(tx, authUserId, orgId);

      if (input.granted) {
        const [target] = await tx.$queryRaw<Array<{ id: string }>>`
          select account.id from public.accounts account
          join public.user_roles role on role.org_id = account.org_id and role.account_id = account.id
          where account.org_id = ${orgId}::uuid and account.id = ${accountId}::uuid
            and account.status = 'active' and account.deleted_at is null
            and role.role_key in ('owner', 'admin', 'staff') and role.deleted_at is null
          limit 1
        `;
        if (!target)
          throw new BadRequestException('Active organization staff account required');
      }

      const result = input.granted
        ? await tx.orgBillingStaff.createMany({
            data: [{ orgId, accountId }],
            skipDuplicates: true,
          })
        : await tx.orgBillingStaff.deleteMany({ where: { orgId, accountId } });
      if (!result.count) return { status: 'unchanged' as const };

      await tx.billingAuditEvent.create({
        data: {
          orgId,
          actorId: owner.id,
          actorKind: 'staff',
          action: input.granted ? 'billing_access_granted' : 'billing_access_revoked',
          targetId: accountId,
          reason: input.reason?.trim() || DEFAULT_BILLING_ACCESS_REASON,
          requestSource: 'billing-api',
          beforeValues: { granted: !input.granted },
          afterValues: { granted: input.granted },
        },
      });
      return { status: 'changed' as const };
    });
  }
}
