import { describe, expect, it, vi } from 'vitest';

import {
  STRIPE_LINK_STORAGE_KEY,
  paymentProvidersApi,
  readPendingStripeLink,
} from '@iconicedu/web/lib/billing/payment-providers.api';

function storageWith(value: unknown) {
  return {
    getItem: (key: string) =>
      key === STRIPE_LINK_STORAGE_KEY ? JSON.stringify(value) : null,
  };
}

describe('payment providers api', () => {
  it('calls the organization-scoped API routes', async () => {
    const api = { get: vi.fn(), post: vi.fn(), put: vi.fn() };
    const providers = paymentProvidersApi(api, 'org/1');
    await providers.list();
    await providers.startStripeOnboarding({ returnPath: '/a', refreshPath: '/b' });
    await providers.setStripeEnabled({ enabled: false, reason: 'Pause' });
    expect(api.get).toHaveBeenCalledWith('/billing/org%2F1/payment-providers');
    expect(api.post).toHaveBeenCalledWith(
      '/billing/org%2F1/payment-providers/stripe/onboarding',
      { returnPath: '/a', refreshPath: '/b' },
    );
    expect(api.put).toHaveBeenCalledWith(
      '/billing/org%2F1/payment-providers/stripe/enabled',
      { enabled: false, reason: 'Pause' },
    );
  });

  it('remembers which organization started a Stripe link for 15 minutes', () => {
    const pending = { orgId: 'org-1', orgSlug: 'iconic-academy', startedAt: 1_000 };
    expect(readPendingStripeLink(storageWith(pending), 1_000 + 60_000)).toEqual(pending);
    expect(readPendingStripeLink(storageWith(pending), 1_000 + 16 * 60_000)).toBeNull();
  });

  it('ignores a stored link it cannot trust as a path', () => {
    expect(
      readPendingStripeLink(
        storageWith({ orgId: 'org-1', orgSlug: '//evil.example', startedAt: 1 }),
        1,
      ),
    ).toBeNull();
    expect(readPendingStripeLink({ getItem: () => '{not json' }, 1)).toBeNull();
    expect(readPendingStripeLink({ getItem: () => null }, 1)).toBeNull();
  });
});
