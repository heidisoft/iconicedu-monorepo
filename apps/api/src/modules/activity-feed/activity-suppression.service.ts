import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import type {
  ActivityEventSuppressionRuleRow,
  ActivityVerbSuppressionRuleVM,
  ActivityVerbSuppressionSnapshotVM,
  DeleteActivityVerbSuppressionRuleInput,
  UpsertActivityVerbSuppressionRuleInput,
} from '@iconicedu/shared-types';
import { listActivityEventDefinitionTypes } from '@iconicedu/api/lib/activity-feed/definitions/activity-definitions';
import { resolveAccountProfileId } from '@iconicedu/api/lib/auth/account-profile';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

const RULES = 'activity_event_suppression_rules';

function toVM(row: ActivityEventSuppressionRuleRow): ActivityVerbSuppressionRuleVM {
  return {
    id: row.id,
    orgId: row.org_id,
    eventType: row.event_type,
    actorProfileId: row.actor_profile_id ?? null,
    scope: row.actor_profile_id ? 'actor' : 'org',
    isEnabled: row.is_enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function check<T extends { error: { message: string } | null }>(response: T): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response;
}

/**
 * Which activity verbs an org (or one actor in it) keeps out of the feed. Moved
 * from the web route (ADR-038 phase 2). Needs `settings.activity`; writes use the
 * service role only after that check.
 */
@Injectable()
export class ActivitySuppressionService {
  private async actor(authUserId: string, orgId: string) {
    const access = await requireOrgPermission(authUserId, orgId, 'settings.activity');
    const supabase = createSupabaseServiceClient();
    const profileId = await resolveAccountProfileId(supabase, access.accountId);
    return { supabase, profileId };
  }

  async list(
    authUserId: string,
    orgId: string,
  ): Promise<ActivityVerbSuppressionSnapshotVM> {
    if (!orgId) throw new BadRequestException('orgId is required');
    const { supabase } = await this.actor(authUserId, orgId);
    const [rules, profiles, events] = await Promise.all([
      supabase
        .from(RULES)
        .select('*')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .order('event_type', { ascending: true })
        .returns<ActivityEventSuppressionRuleRow[]>(),
      supabase
        .from('profiles')
        .select('id, display_name')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .order('display_name', { ascending: true })
        .returns<Array<{ id: string; display_name: string | null }>>(),
      supabase
        .from('activity_events')
        .select('event_type')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .limit(1000)
        .returns<Array<{ event_type: string }>>(),
    ]);
    check(rules);
    check(profiles);
    check(events);

    const known = new Set(listActivityEventDefinitionTypes());
    const seen = new Set((events.data ?? []).map((row) => row.event_type));
    for (const row of rules.data ?? []) seen.add(row.event_type);

    const all = (rules.data ?? []).map(toVM);
    return {
      orgRules: all.filter((item) => item.scope === 'org'),
      actorRules: all.filter((item) => item.scope === 'actor'),
      verbCatalog: Array.from(new Set([...known, ...seen]))
        .sort()
        .map((eventType) => ({
          eventType,
          isKnown: known.has(eventType),
          isReadOnly: !known.has(eventType),
        })),
      profiles: (profiles.data ?? []).map((profile) => ({
        profileId: profile.id,
        displayName: profile.display_name ?? 'Unknown',
      })),
    };
  }

  async upsert(
    authUserId: string,
    input: UpsertActivityVerbSuppressionRuleInput,
  ): Promise<ActivityVerbSuppressionRuleVM> {
    const eventType = input?.eventType?.trim();
    const actorProfileId = input?.actorProfileId?.trim() || null;
    if (!input?.orgId || !eventType || typeof input.isEnabled !== 'boolean') {
      throw new BadRequestException('Missing required fields.');
    }
    const { supabase, profileId } = await this.actor(authUserId, input.orgId);
    const now = new Date().toISOString();

    // The live rule for this verb and scope: the org's own, or one actor's.
    let update = supabase
      .from(RULES)
      .update({
        is_enabled: input.isEnabled,
        updated_at: now,
        updated_by: profileId,
        deleted_at: null,
        deleted_by: null,
      })
      .eq('org_id', input.orgId)
      .eq('event_type', eventType)
      .is('deleted_at', null);
    update = actorProfileId
      ? update.eq('actor_profile_id', actorProfileId)
      : update.is('actor_profile_id', null);
    const updated = check(
      await update.select('*').maybeSingle<ActivityEventSuppressionRuleRow>(),
    );
    if (updated.data) return toVM(updated.data);

    const inserted = check(
      await supabase
        .from(RULES)
        .insert({
          org_id: input.orgId,
          event_type: eventType,
          actor_profile_id: actorProfileId,
          is_enabled: input.isEnabled,
          created_at: now,
          created_by: profileId,
          updated_at: now,
          updated_by: profileId,
        })
        .select('*')
        .single<ActivityEventSuppressionRuleRow>(),
    );
    return toVM(inserted.data!);
  }

  async remove(
    authUserId: string,
    input: DeleteActivityVerbSuppressionRuleInput,
  ): Promise<{ deletedCount: number }> {
    const eventType = input?.eventType?.trim();
    const actorProfileId = input?.actorProfileId?.trim() || null;
    if (!input?.orgId || !eventType)
      throw new BadRequestException('Missing required fields.');
    const { supabase, profileId } = await this.actor(authUserId, input.orgId);
    const now = new Date().toISOString();
    let removal = supabase
      .from(RULES)
      .update({
        deleted_at: now,
        deleted_by: profileId,
        updated_at: now,
        updated_by: profileId,
      })
      .eq('org_id', input.orgId)
      .eq('event_type', eventType)
      .is('deleted_at', null);
    removal = actorProfileId
      ? removal.eq('actor_profile_id', actorProfileId)
      : removal.is('actor_profile_id', null);
    const deleted = check(
      await removal.select('*').returns<ActivityEventSuppressionRuleRow[]>(),
    );
    return { deletedCount: deleted.data?.length ?? 0 };
  }
}
