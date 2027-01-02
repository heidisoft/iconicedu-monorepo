import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { createServerClientMock } = vi.hoisted(() => ({
  createServerClientMock: vi.fn(),
}));

vi.mock('@supabase/ssr', () => ({
  createServerClient: createServerClientMock,
}));

vi.mock('@iconicedu/web/lib/config/env', () => ({
  getPublicWebEnv: () => ({
    supabaseUrl: 'https://project.supabase.test',
    supabasePublishableKey: 'publishable-key',
  }),
}));

import { refreshSupabaseSession } from '@iconicedu/web/lib/supabase/middleware';
import { config, middleware } from '../../middleware';

describe('refreshSupabaseSession', () => {
  beforeEach(() => {
    createServerClientMock.mockReset();
  });

  it('validates sessions without redirecting when no cookie refresh is needed', async () => {
    const getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: null });
    createServerClientMock.mockReturnValue({ auth: { getUser } });
    const request = new NextRequest('https://app.iconicedu.test/login');

    const response = await refreshSupabaseSession(request);

    expect(getUser).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('cache-control')).toBeNull();
  });

  it('tells the app which workspace the request concerns', async () => {
    createServerClientMock.mockReturnValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) },
    });
    const response = await refreshSupabaseSession(
      new NextRequest('https://app.iconicedu.test/north/admin/users'),
    );
    expect(response.headers.get('x-middleware-request-x-iconicedu-workspace')).toBe(
      'north',
    );
  });

  it('copies refreshed cookies to both the request and response', async () => {
    createServerClientMock.mockImplementation(
      (
        _url: string,
        _key: string,
        options: {
          cookies: {
            setAll: (
              cookies: Array<{
                name: string;
                value: string;
                options: Record<string, unknown>;
              }>,
            ) => void;
          };
        },
      ) => ({
        auth: {
          getUser: vi.fn(async () => {
            options.cookies.setAll([
              {
                name: 'sb-session',
                value: 'rotated-session',
                options: { path: '/', httpOnly: false, sameSite: 'lax' },
              },
            ]);
            return { data: { user: { id: 'test-user' } }, error: null };
          }),
          getSession: vi.fn(async () => ({ data: { session: null } })),
        },
      }),
    );
    const request = new NextRequest('https://app.iconicedu.test/acme');

    const response = await middleware(request);

    expect(request.cookies.get('sb-session')?.value).toBe('rotated-session');
    expect(response.cookies.get('sb-session')?.value).toBe('rotated-session');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toContain('Cookie');
  });

  describe('admin pages', () => {
    function signedIn() {
      createServerClientMock.mockReturnValue({
        auth: {
          getUser: vi
            .fn()
            .mockResolvedValue({ data: { user: { id: 'u1' } }, error: null }),
          getSession: vi
            .fn()
            .mockResolvedValue({ data: { session: { access_token: 'token-1' } } }),
        },
      });
    }
    const access = (roles: string[], permissions: string[]) =>
      new Response(
        JSON.stringify({
          orgId: 'o',
          accountId: 'a',
          roles,
          permissions,
          isPrimaryOwner: false,
          customRole: null,
        }),
        { status: 200 },
      );

    afterEach(() => vi.unstubAllGlobals());

    it('answers 403 with no page content to staff without the permission', async () => {
      signedIn();
      const fetchMock = vi.fn().mockResolvedValue(access(['staff'], ['users.view']));
      vi.stubGlobal('fetch', fetchMock);
      const response = await middleware(
        new NextRequest('https://app.iconicedu.test/i/admin/settings/roles?tab=roles'),
      );
      expect(response.status).toBe(403);
      const html = await response.text();
      expect(html).toContain('You don’t have access to this page');
      expect(html).not.toContain('Who runs the organization');
      expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/org-access\/slug\/i\/me$/);
    });

    it('lets a permitted person through to the page', async () => {
      signedIn();
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(access(['owner'], ['roles.manage'])),
      );
      const response = await middleware(
        new NextRequest('https://app.iconicedu.test/i/admin/settings/roles'),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('x-middleware-next')).toBe('1');
    });

    it('answers 503 rather than opening the page when access cannot be checked', async () => {
      signedIn();
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
      const response = await middleware(
        new NextRequest('https://app.iconicedu.test/i/admin/users'),
      );
      expect(response.status).toBe(503);
    });

    it('leaves signed-out visitors to the page, which sends them to sign in', async () => {
      createServerClientMock.mockReturnValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
        },
      });
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const response = await middleware(
        new NextRequest('https://app.iconicedu.test/i/admin/settings/roles'),
      );
      expect(fetchMock).not.toHaveBeenCalled();
      expect(response.headers.get('x-middleware-next')).toBe('1');
    });
  });

  it('excludes static assets and unauthenticated webhooks from the matcher', () => {
    expect(config.matcher[0]).toContain('_next/static');
    expect(config.matcher[0]).toContain('_next/image');
    expect(config.matcher[0]).toContain('api/webhooks');
  });
});
