import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

const { notFoundMock } = vi.hoisted(() => ({
  notFoundMock: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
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

  it('shows sign-up rules for authorized staff', async () => {
    render(await Page({ params }));
    expect(screen.getByTestId('signup-rules')).toHaveTextContent('org-1');
  });

  it('rejects staff without sign-up permissions', async () => {
    vi.mocked(requireAdminOrgContext).mockResolvedValue({
      ok: false,
      status: 403,
      message: 'Forbidden',
    } as AdminContext);
    await expect(Page({ params })).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
