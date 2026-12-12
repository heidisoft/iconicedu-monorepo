import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

const { notFoundMock, flag } = vi.hoisted(() => ({
  notFoundMock: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  flag: vi.fn(),
}));

vi.mock('next/navigation', () => ({ notFound: () => notFoundMock() }));
vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({})),
}));
vi.mock('@iconicedu/web/lib/org/builders/org.builder', () => ({
  buildOrgBySlug: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/admin/require-admin-org-context', () => ({
  requireAdminOrgContext: vi.fn(),
}));
vi.mock('@iconicedu/web/flags', () => ({
  enableMemberPolicies: { run: (...args: unknown[]) => flag(...args) },
}));
vi.mock('@iconicedu/web/components/admin/member-rules', () => ({
  SignupRulesSection: ({ orgId }: { orgId: string }) => (
    <div data-testid="signup-rules">{orgId}</div>
  ),
}));
vi.mock('@iconicedu/web/components/admin/admin-area-menu', () => ({
  AdminAreaMenu: () => null,
}));
vi.mock('@iconicedu/web/components/admin/admin-page-layout', () => ({
  AdminPageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AdminPageHeading: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

type AdminContext = Awaited<ReturnType<typeof requireAdminOrgContext>>;
const params = Promise.resolve({ orgSlug: 'iconic-academy' });

describe('sign-up settings page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(buildOrgBySlug).mockResolvedValue({ id: 'org-1' } as Awaited<
      ReturnType<typeof buildOrgBySlug>
    >);
    vi.mocked(requireAdminOrgContext).mockResolvedValue({
      ok: true,
      actorProfileId: 'admin-1',
    } as AdminContext);
  });

  it('shows the sign-up rules when member rules are on', async () => {
    flag.mockResolvedValue(true);
    render(await Page({ params }));
    expect(screen.getByTestId('signup-rules')).toHaveTextContent('org-1');
    expect(flag).toHaveBeenCalledWith({ identify: { orgId: 'org-1' } });
  });

  it('is not found while the flag is off', async () => {
    flag.mockResolvedValue(false);
    await expect(Page({ params })).rejects.toThrow('NEXT_NOT_FOUND');
    expect(requireAdminOrgContext).not.toHaveBeenCalled();
  });
});
