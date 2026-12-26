import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createFakeSupabase } from '../../../test/fake-supabase';
import { OrgDirectoryService } from './org-directory.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

/**
 * A workspace's name and address (ADR-038 phase 4d), which the sign-in pages show
 * before anyone signs in. Nothing else about the workspace is returned.
 */
const ORG_A = '11111111-1111-4111-8111-111111111111';
const service = new OrgDirectoryService();

beforeEach(() => {
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(
    createFakeSupabase({
      orgs: [
        {
          id: ORG_A,
          name: 'Alpha',
          slug: 'alpha',
          contact_email: 'x@example.invalid',
          created_at: '2026-01-01',
          deleted_at: null,
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          name: 'Beta',
          slug: 'beta',
          created_at: '2026-02-01',
          deleted_at: null,
        },
        {
          id: '33333333-3333-4333-8333-333333333333',
          name: 'Gone',
          slug: 'gone',
          created_at: '2025-01-01',
          deleted_at: '2026-01-01',
        },
      ],
    }),
  );
});

it('finds a workspace by its address or id, with only its name and address', async () => {
  await expect(service.bySlug('alpha')).resolves.toEqual({
    id: ORG_A,
    name: 'Alpha',
    slug: 'alpha',
  });
  await expect(service.byId(ORG_A)).resolves.toEqual({
    id: ORG_A,
    name: 'Alpha',
    slug: 'alpha',
  });
});

it('hides deleted workspaces and ignores malformed addresses', async () => {
  await expect(service.bySlug('gone')).resolves.toBeNull();
  await expect(service.bySlug('nope')).resolves.toBeNull();
  await expect(service.bySlug('../alpha')).resolves.toBeNull();
  await expect(service.byId('not-a-uuid')).resolves.toBeNull();
});

it('names the oldest workspace as the default', async () => {
  await expect(service.defaultOrg()).resolves.toEqual({
    id: ORG_A,
    name: 'Alpha',
    slug: 'alpha',
  });
});
