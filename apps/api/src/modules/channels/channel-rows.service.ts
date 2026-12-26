import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type {
  ChannelCapabilityRow,
  ChannelMemberRow,
  ChannelReadStateRow,
  ChannelReadStatesVM,
  ChannelRow,
  ChannelRowsVM,
} from '@iconicedu/shared-types';
import { addOnEnabled } from '@iconicedu/api/lib/org/add-ons';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

type Db = ReturnType<typeof createSupabaseSessionClient>;

const CHANNEL_COLUMNS =
  'id, org_id, kind, topic, icon_key, description, visibility, purpose, status, dm_key, posting_policy_kind, allow_threads, allow_reactions, primary_entity_kind, primary_entity_id, live_session_config, ui_theme_key, ui_defaults, created_by_profile_id, created_at, archived_at, created_by, updated_at, updated_by, deleted_at, deleted_by';
const MEMBER_COLUMNS =
  'id, org_id, channel_id, profile_id, joined_at, role_in_channel, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by';
const CAPABILITY_COLUMNS =
  'id, org_id, channel_id, capability, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by';
const READ_STATE_COLUMNS =
  'id, org_id, channel_id, thread_id, account_id, last_read_message_id, last_read_at, unread_count, manually_marked_unread, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by';

function rows<T>(result: { data: T[] | null; error: { message: string } | null }) {
  if (result.error) throw new InternalServerErrorException(result.error.message);
  return result.data ?? [];
}

/** Channel-level read states (no thread) of these accounts. */
function channelReadStates(db: Db, orgId: string, accountIds: string[]) {
  return db
    .from('channel_read_state')
    .select(READ_STATE_COLUMNS)
    .eq('org_id', orgId)
    .in('account_id', accountIds)
    .is('thread_id', null)
    .returns<ChannelReadStateRow[]>();
}

/** Thread read states of these accounts. */
function threadReadStates(db: Db, orgId: string, accountIds: string[]) {
  return db
    .from('channel_read_state')
    .select(READ_STATE_COLUMNS)
    .eq('org_id', orgId)
    .in('account_id', accountIds)
    .not('thread_id', 'is', null)
    .is('deleted_at', null)
    .returns<ChannelReadStateRow[]>();
}

const none = Promise.resolve({ data: [], error: null });

/**
 * Channel rows for web's channel builders and sidebar (ADR-038 phase 5e). Every read uses
 * the person's session, as web's did, so row-level security decides what they see.
 */
@Injectable()
export class ChannelRowsService {
  /**
   * The org's channels the person can see, or the one with this id or direct-message key,
   * with their members and capabilities, and the account's read states.
   */
  async list(
    accessToken: string,
    input: { orgId: string; channelId?: string; dmKey?: string; accountId?: string },
  ): Promise<ChannelRowsVM> {
    const db = createSupabaseSessionClient(accessToken);
    let query = db
      .from('channels')
      .select(CHANNEL_COLUMNS)
      .eq('org_id', input.orgId)
      .is('deleted_at', null);
    if (input.channelId) query = query.eq('id', input.channelId);
    if (input.dmKey) query = query.eq('dm_key', input.dmKey);
    const all = rows(
      await query.order('created_at', { ascending: false }).returns<ChannelRow[]>(),
    );
    // ADR-040 §8: communities are hidden while the add-on is off.
    const channels =
      all.some((channel) => channel.purpose === 'community') &&
      !(await addOnEnabled(input.orgId, 'community_channels'))
        ? all.filter((channel) => channel.purpose !== 'community')
        : all;
    const channelIds = channels.map((channel) => channel.id);
    const accountIds = input.accountId ? [input.accountId] : [];
    const [members, capabilities, readStates, threads] = await Promise.all([
      channelIds.length
        ? db
            .from('channel_members')
            .select(MEMBER_COLUMNS)
            .eq('org_id', input.orgId)
            .in('channel_id', channelIds)
            .is('deleted_at', null)
            .returns<ChannelMemberRow[]>()
        : none,
      channelIds.length
        ? db
            .from('channel_capabilities')
            .select(CAPABILITY_COLUMNS)
            .eq('org_id', input.orgId)
            .in('channel_id', channelIds)
            .is('deleted_at', null)
            .returns<ChannelCapabilityRow[]>()
        : none,
      channelIds.length && accountIds.length
        ? channelReadStates(db, input.orgId, accountIds)
        : none,
      channelIds.length && accountIds.length
        ? threadReadStates(db, input.orgId, accountIds)
        : none,
    ]);
    return {
      channels,
      members: rows<ChannelMemberRow>(members),
      capabilities: rows<ChannelCapabilityRow>(capabilities),
      readStates: rows<ChannelReadStateRow>(readStates),
      threadReadStates: rows<ChannelReadStateRow>(threads),
    };
  }

  /** These accounts' channel and thread read states, as far as the person may read them. */
  async readStates(
    accessToken: string,
    orgId: string,
    accountIds: string[],
  ): Promise<ChannelReadStatesVM> {
    if (!accountIds.length) return { channels: [], threads: [] };
    const db = createSupabaseSessionClient(accessToken);
    const [channels, threads] = await Promise.all([
      channelReadStates(db, orgId, accountIds),
      threadReadStates(db, orgId, accountIds),
    ]);
    return { channels: rows(channels), threads: rows(threads) };
  }
}
