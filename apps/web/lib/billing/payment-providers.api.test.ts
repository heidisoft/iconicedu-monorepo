import { describe, expect, it, vi } from 'vitest';

import { paymentProvidersApi } from '@iconicedu/web/lib/billing/payment-providers.api';

describe('payment providers api', () => {
  it('calls the organization-scoped API routes', async () => {
    const api = { get: vi.fn(), post: vi.fn(), put: vi.fn() };
    const providers = paymentProvidersApi(api, 'org/1');
    await providers.list();
    await providers.refreshStripe();
    await providers.setStripeEnabled({ enabled: false, reason: 'Pause' });
    expect(api.get).toHaveBeenCalledWith('/billing/org%2F1/payment-providers');
    expect(api.post).toHaveBeenCalledWith(
      '/billing/org%2F1/payment-providers/stripe/refresh',
      {},
    );
    expect(api.put).toHaveBeenCalledWith(
      '/billing/org%2F1/payment-providers/stripe/enabled',
      { enabled: false, reason: 'Pause' },
    );
  });
});
