import type { ChannelCreatePayload } from '@iconicedu/shared-types';

import { requireAdminAuthContext } from '@iconicedu/web/lib/admin/_auth-context';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

/**
 * Channel changes from the admin screens. apps/api checks the permission each one needs,
 * who may be added, and records it in the audit log.
 */
async function channelsApi() {
  const { supabase, orgId } = await requireAdminAuthContext();
  return {
    api: createApiClient(supabase),
    path: `/admin/channels/${encodeURIComponent(orgId)}`,
  };
}

export async function createAdminChannel(payload: ChannelCreatePayload): Promise<string> {
  const { api, path } = await channelsApi();
  const { channelId } = await api.post<{ channelId: string }>(path, payload);
  return channelId;
}

export async function updateAdminChannel(
  channelId: string,
  payload: ChannelCreatePayload,
): Promise<void> {
  const { api, path } = await channelsApi();
  await api.patch(`${path}/${encodeURIComponent(channelId)}`, payload);
}

export async function archiveAdminChannel(channelId: string): Promise<void> {
  const { api, path } = await channelsApi();
  await api.post(`${path}/${encodeURIComponent(channelId)}/archive`, {});
}

export async function restoreAdminChannel(channelId: string): Promise<void> {
  const { api, path } = await channelsApi();
  await api.post(`${path}/${encodeURIComponent(channelId)}/restore`, {});
}

export async function deleteAdminChannel(channelId: string): Promise<void> {
  const { api, path } = await channelsApi();
  await api.delete(`${path}/${encodeURIComponent(channelId)}`);
}
