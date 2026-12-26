import { beforeEach, expect, it, vi } from 'vitest';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import {
  billingHrefFor,
  joinCoverageFromError,
  joinOrExplainPayment,
} from './join-payment-needed';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('@iconicedu/ui-web', () => ({ toast: { error: toastError } }));

const coverage = {
  status: 'payment_needed' as const,
  familyId: 'family-a',
  currency: 'USD',
  amountMinor: 9000,
  allowanceEndsOn: null,
  lessonStartAt: '2026-12-07T17:00:00Z',
  overridden: false,
};

beforeEach(() => vi.clearAllMocks());

it('reads the coverage only from a 402 payment_needed error', () => {
  expect(
    joinCoverageFromError(
      new ApiHttpError(402, 'Credit is needed', { code: 'payment_needed', coverage }),
    ),
  ).toEqual(coverage);
  expect(
    joinCoverageFromError(new ApiHttpError(403, 'Forbidden', { coverage })),
  ).toBeNull();
  expect(joinCoverageFromError(new Error('offline'))).toBeNull();
});

it('links to the family on the Billing page', () => {
  expect(billingHrefFor(coverage, 'iconic-academy')).toBe(
    '/iconic-academy/billing?family=family-a',
  );
});

it('explains a refused join instead of throwing, and rethrows anything else', async () => {
  await expect(
    joinOrExplainPayment(
      () =>
        Promise.reject(
          new ApiHttpError(402, 'Credit is needed', { code: 'payment_needed', coverage }),
        ),
      'iconic-academy',
    ),
  ).resolves.toBeNull();
  expect(toastError).toHaveBeenCalledWith(
    'Credit is needed to join this lesson',
    expect.objectContaining({ action: expect.objectContaining({ label: 'Add credit' }) }),
  );
  await expect(
    joinOrExplainPayment(() => Promise.reject(new Error('offline')), 'iconic-academy'),
  ).rejects.toThrow('offline');
  await expect(joinOrExplainPayment(() => Promise.resolve('ok'))).resolves.toBe('ok');
});
