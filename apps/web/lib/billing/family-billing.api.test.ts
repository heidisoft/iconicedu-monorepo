import { describe, expect, it, vi } from 'vitest';

import {
  familyBillingApi,
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';

describe('family billing api', () => {
  it('calls the family-scoped API routes', async () => {
    const api = { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() };
    const billing = familyBillingApi(api, 'org-1');
    await billing.myFamilies();
    await billing.summary('family-1');
    await billing.quote('family-1', 'USD', { itemIds: ['doc-1'] });
    await billing.pay('family-1', {
      currency: 'USD',
      selection: { payAll: true },
      quoteVersion: 'v',
      returnPath: '/iconic/billing',
    });
    await billing.removeCard('family-1', 'card/1');
    expect(api.get).toHaveBeenCalledWith('/billing/org-1/my-families');
    expect(api.get).toHaveBeenCalledWith('/billing/org-1/families/family-1/billing');
    expect(api.post).toHaveBeenCalledWith(
      '/billing/org-1/families/family-1/billing/quote',
      {
        currency: 'USD',
        itemIds: ['doc-1'],
      },
    );
    expect(api.post).toHaveBeenCalledWith(
      '/billing/org-1/families/family-1/billing/payments',
      { currency: 'USD', payAll: true, quoteVersion: 'v', returnPath: '/iconic/billing' },
    );
    expect(api.delete).toHaveBeenCalledWith(
      '/billing/org-1/families/family-1/billing/card/card%2F1',
    );
  });

  it('formats and parses amounts in the currency’s minor units', () => {
    expect(formatMinor(4500, 'USD', 'en-US')).toBe('$45.00');
    expect(formatMinor(4500, 'JPY', 'en-US')).toBe('¥4,500');
    expect(parseMajorToMinor('45.5', 'USD')).toBe(4550);
    expect(parseMajorToMinor('45', 'JPY')).toBe(45);
    expect(parseMajorToMinor('4.555', 'USD')).toBeNull();
    expect(parseMajorToMinor('-1', 'USD')).toBeNull();
    expect(parseMajorToMinor('abc', 'USD')).toBeNull();
  });
});
