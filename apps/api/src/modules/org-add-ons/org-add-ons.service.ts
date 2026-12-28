import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  isOrgAddOnKey,
  ORG_ADD_ON_DETAILS,
  ORG_ADD_ON_KEYS,
  ORG_ADD_ON_OPTIONS,
  type OrgAccessVM,
  type OrgAddOnKey,
  type OrgAddOnsVM,
  type SetOrgAddOnPayload,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type AddOnRow = {
  add_on: string;
  enabled: boolean;
  changed_at: string;
  options?: Record<string, boolean> | null;
};

/** Only an owner switches add-ons (ADR-040 §8). */
const isOwner = (access: OrgAccessVM) => access.roles.includes('owner');

/**
 * ADR-040 §8: Settings → Add-ons. Any member may read what is on; only an owner
 * switches one. Turning one off hides it and keeps its data.
 */
@Injectable()
export class OrgAddOnsService {
  async list(authUserId: string, orgId: string): Promise<OrgAddOnsVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    return this.view(orgId, access);
  }

  async set(
    authUserId: string,
    orgId: string,
    addOn: string,
    input: SetOrgAddOnPayload,
  ): Promise<OrgAddOnsVM> {
    if (!isOrgAddOnKey(addOn)) throw new NotFoundException('Unknown add-on');
    const access = await loadOrgAccess(authUserId, orgId);
    if (!isOwner(access))
      throw new ForbiddenException('Only an owner can switch add-ons');
    const changed = Object.entries(input.options ?? {});
    const known = (ORG_ADD_ON_OPTIONS[addOn] ?? []).map((option) => option.key);
    if (changed.some(([key, on]) => !known.includes(key) || typeof on !== 'boolean'))
      throw new BadRequestException('Unknown add-on option');
    const { enabled } = input;
    const supabase = createSupabaseServiceClient();
    const before = (await this.rows(orgId)).find((row) => row.add_on === addOn);
    const optionsBefore = before?.options ?? {};
    const options = { ...optionsBefore, ...input.options };
    const optionsChanged = changed.some(
      ([key, on]) => (optionsBefore[key] ?? true) !== on,
    );
    if ((before?.enabled ?? false) !== enabled || optionsChanged) {
      const { error } = await supabase.from('org_add_ons').upsert(
        {
          org_id: orgId,
          add_on: addOn,
          enabled,
          options,
          changed_at: new Date().toISOString(),
          changed_by_account_id: access.accountId,
        },
        { onConflict: 'org_id,add_on' },
      );
      if (error) throw new InternalServerErrorException('Could not save the add-on');
      await recordOrgAuditEvent(supabase, {
        orgId,
        actorAccountId: access.accountId,
        action: 'org_add_on.changed',
        targetType: 'org_add_on',
        targetId: addOn,
        details: {
          addOn,
          before: before?.enabled ?? false,
          after: enabled,
          ...(optionsChanged ? { optionsBefore, optionsAfter: options } : {}),
        },
      });
    }
    return this.view(orgId, access);
  }

  private async rows(orgId: string): Promise<AddOnRow[]> {
    const { data, error } = await createSupabaseServiceClient()
      .from('org_add_ons')
      .select('add_on, enabled, changed_at, options')
      .eq('org_id', orgId)
      .returns<AddOnRow[]>();
    if (error) throw new InternalServerErrorException('Could not load add-ons');
    return data ?? [];
  }

  private async view(orgId: string, access: OrgAccessVM): Promise<OrgAddOnsVM> {
    const rows = await this.rows(orgId);
    const byKey = new Map(rows.map((row) => [row.add_on, row]));
    return {
      canManage: isOwner(access),
      addOns: ORG_ADD_ON_KEYS.map((key: OrgAddOnKey) => ({
        key,
        ...ORG_ADD_ON_DETAILS[key],
        enabled: byKey.get(key)?.enabled ?? false,
        changedAt: byKey.get(key)?.changed_at ?? null,
        ...(ORG_ADD_ON_OPTIONS[key]
          ? {
              options: ORG_ADD_ON_OPTIONS[key].map((option) => ({
                ...option,
                enabled: byKey.get(key)?.options?.[option.key] ?? true,
              })),
            }
          : {}),
      })),
    };
  }
}
