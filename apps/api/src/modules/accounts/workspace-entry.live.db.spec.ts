import { randomUUID } from 'crypto';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { WorkspaceEntryService } from './workspace-entry.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * Entering a workspace (ADR-038 phase 4a) against the local database. It uses
 * the person's session, so row-level security decides what it may do.
 */
describeLive('entering a workspace (live)', () => {
  let world: LiveConversations;
  let parent: Person;
  const service = new WorkspaceEntryService();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    parent = await world.person('guardian', { name: 'Entering Parent' });
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('returns the person’s own account, the same each time', async () => {
    const first = await service.enter(parent.token, world.orgId);
    const again = await service.enter(parent.token, world.orgId);
    expect(first.account).toMatchObject({ id: parent.accountId, org_id: world.orgId });
    expect(again.account.id).toBe(first.account.id);
    expect(first.invite).toBeNull();
  });

  it('cannot make an account in a workspace the person does not belong to', async () => {
    // Only admins may insert accounts; sign-up goes through onboarding instead.
    await expect(service.enter(parent.token, randomUUID())).rejects.toThrow();
  });
});
