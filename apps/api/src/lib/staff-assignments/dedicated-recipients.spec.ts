import { Logger } from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { resolveDedicatedRecipients } from './dedicated-recipients';

// Who is chosen is tested against the real database in dedicated-routing.live.db.spec.ts.
describe('resolveDedicatedRecipients', () => {
  it('leaves the notice to everyone when the lookup fails', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const supabase = {
      rpc: async () => ({ data: null, error: { message: 'timeout' } }),
    } as unknown as SupabaseServiceClient;
    await expect(
      resolveDedicatedRecipients({
        supabase,
        orgId: 'org',
        permission: 'messages.view',
        learningSpaceId: 'space',
        families: async () => [],
      }),
    ).resolves.toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('timeout'));
    warn.mockRestore();
  });
});
