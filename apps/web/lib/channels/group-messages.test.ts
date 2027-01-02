import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: vi.fn(() => ({ get, post })),
}));

import { createGroupMessagesClient, getGroupOrigin } from './group-messages';

const supabase = {} as SupabaseClient;
const target = { orgId: 'org', channelId: 'chat', profileId: 'me' };

describe('group messages client', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
  });

  it('asks the API for people, starts a group from the chat, and leaves', async () => {
    const client = createGroupMessagesClient(supabase, target);
    await client.loadOptions();
    expect(get).toHaveBeenCalledWith('/channels/group-options', target);
    await client.addPeople(['kid']);
    expect(post).toHaveBeenCalledWith('/channels/chat/add-people', {
      orgId: 'org',
      profileId: 'me',
      profileIds: ['kid'],
    });
    await client.leave();
    expect(post).toHaveBeenLastCalledWith('/channels/chat/leave', {
      orgId: 'org',
      profileId: 'me',
    });
  });

  it('names where a group came from, and shows nothing when that fails', async () => {
    get.mockResolvedValueOnce({ startedFrom: ['Ana'] });
    await expect(getGroupOrigin(supabase, target)).resolves.toEqual(['Ana']);
    get.mockRejectedValueOnce(new Error('down'));
    await expect(getGroupOrigin(supabase, target)).resolves.toBeNull();
  });
});
