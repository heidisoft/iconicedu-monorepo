import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { StripeConnectCallback } from '@iconicedu/web/app/stripe-connect/callback/stripe-connect-callback';
import { STRIPE_LINK_STORAGE_KEY } from '@iconicedu/web/lib/billing/payment-providers.api';

const { postMock, replaceMock, searchParams } = vi.hoisted(() => ({
  postMock: vi.fn(),
  replaceMock: vi.fn(),
  searchParams: { value: new URLSearchParams() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => searchParams.value,
}));

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get: vi.fn(), post: postMock, put: vi.fn() }),
}));

function rememberLink() {
  window.sessionStorage.setItem(
    STRIPE_LINK_STORAGE_KEY,
    JSON.stringify({ orgId: 'org-1', orgSlug: 'iconic-academy', startedAt: Date.now() }),
  );
}

describe('StripeConnectCallback', () => {
  beforeEach(() => {
    postMock.mockReset();
    replaceMock.mockReset();
    window.sessionStorage.clear();
  });

  it('finishes the link for the organization that started it, once', async () => {
    rememberLink();
    searchParams.value = new URLSearchParams('code=ac_123&state=state-value-1234567890');
    postMock.mockResolvedValue({ status: 'active' });
    render(<StripeConnectCallback />);

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith(
        '/iconic-academy/admin/settings/payments?stripe=linked',
      ),
    );
    expect(postMock).toHaveBeenCalledTimes(1);
    expect(postMock).toHaveBeenCalledWith(
      '/billing/org-1/payment-providers/stripe/oauth/complete',
      { code: 'ac_123', state: 'state-value-1234567890' },
    );
    expect(window.sessionStorage.getItem(STRIPE_LINK_STORAGE_KEY)).toBeNull();
  });

  it('sends nothing when the link was not started in this browser', async () => {
    searchParams.value = new URLSearchParams('code=ac_123&state=state-value-1234567890');
    render(<StripeConnectCallback />);
    expect(await screen.findByText(/opened in another browser/)).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });

  it('reports a cancelled link without calling the API', async () => {
    rememberLink();
    searchParams.value = new URLSearchParams('error=access_denied');
    render(<StripeConnectCallback />);
    expect(await screen.findByText(/cancelled in Stripe/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Back to payment settings' }).getAttribute('href'),
    ).toBe('/iconic-academy/admin/settings/payments');
    expect(postMock).not.toHaveBeenCalled();
  });

  it('shows the API reason when Stripe or the state is refused', async () => {
    rememberLink();
    searchParams.value = new URLSearchParams('code=ac_123&state=state-value-1234567890');
    postMock.mockRejectedValue(
      new Error('This Stripe account is already connected to another organization.'),
    );
    render(<StripeConnectCallback />);
    expect(
      await screen.findByText(/already connected to another organization/),
    ).toBeTruthy();
  });
});
