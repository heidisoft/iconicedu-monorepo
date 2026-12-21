import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  ORG_PERMISSION_DETAILS,
  type DefaultFamilyLeadPayload,
  type DefaultFamilyLeadResponse,
} from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { assertDedicatedStaffEnabled } from '@iconicedu/api/lib/staff-assignments/dedicated-staff-flag';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import { avatarOf } from '@iconicedu/api/modules/support/support.service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { uuidOf } from './staff-assignments.service';

export function parseDefaultFamilyLead(body: unknown): DefaultFamilyLeadPayload {
  const input = (body ?? {}) as Record<string, unknown>;
  return {
    orgId: uuidOf(input.orgId, 'orgId'),
    // Asked for by name: leaving it out must not turn the default off.
    profileId: input.profileId === null ? null : uuidOf(input.profileId, 'profileId'),
  };
}

/** Who leads families created from now on (ADR-029). */
@Injectable()
export class DefaultFamilyLeadService {
  constructor(private readonly prisma: PrismaService) {}

  async get(authUserId: string, orgIdInput: unknown): Promise<DefaultFamilyLeadResponse> {
    const orgId = uuidOf(orgIdInput, 'orgId');
    await assertDedicatedStaffEnabled(authUserId);
    const access = await requireOrgPermission(authUserId, orgId, 'users.view');
    return this.load(orgId, access.permissions.includes('staff.assign'));
  }

  async set(authUserId: string, body: unknown): Promise<DefaultFamilyLeadResponse> {
    const input = parseDefaultFamilyLead(body);
    await assertDedicatedStaffEnabled(authUserId);
    const access = await requireOrgPermission(authUserId, input.orgId, 'staff.assign');
    if (!access.permissions.includes('users.view')) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS['users.view'].label} permission required`,
      );
    }
    const { error } = await createSupabaseServiceClient().rpc('set_default_family_lead', {
      p_org_id: input.orgId,
      p_staff_profile_id: input.profileId,
      p_actor_account_id: access.accountId,
    });
    if (error) {
      if (error.code === 'P0001') throw new BadRequestException(error.message);
      throw new InternalServerErrorException('Could not save the lead for new families');
    }
    return this.load(input.orgId, true);
  }

  private async load(
    orgId: string,
    canAssign: boolean,
  ): Promise<DefaultFamilyLeadResponse> {
    const [row] = await this.prisma.$queryRaw<
      Array<{
        id: string;
        display_name: string | null;
        first_name: string | null;
        last_name: string | null;
        avatar_url: string | null;
        active: boolean;
      }>
    >`
      select p.id, p.display_name, p.first_name, p.last_name, p.avatar_url,
             public.is_active_org_staff(d.org_id, p.id) as active
        from public.default_family_leads d
        join public.profiles p on p.id = d.staff_profile_id
       where d.org_id = ${orgId}::uuid`;
    return {
      lead: row
        ? {
            profileId: row.id,
            displayName: participantDisplayName(row),
            avatarUrl: avatarOf(row.avatar_url),
            active: row.active,
          }
        : null,
      canAssign,
    };
  }
}
