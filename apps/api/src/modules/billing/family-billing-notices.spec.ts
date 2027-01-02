import { enqueueBillingNotice } from './billing-notice-event';
import {
  sendCardExpiryReminders,
  sendCombinedPaymentReminders,
} from './family-billing-notices';

jest.mock('./billing-notice-event', () => ({ enqueueBillingNotice: jest.fn() }));
const enqueue = jest.mocked(enqueueBillingNotice);
const logger = { error: jest.fn() };
// Midday in New York.
const NOW = new Date('2037-12-15T17:00:00Z');
const db = (rows: unknown[]) =>
  ({
    $queryRaw: jest.fn().mockResolvedValue(rows),
    $transaction: jest.fn((work: (tx: unknown) => unknown) => work({})),
  }) as never;

const bill = (id: string, accountId = 'account-1') => ({
  id,
  orgId: 'org',
  accountId,
  familyId: `family-of-${accountId}`,
  currency: 'USD',
  dueDate: new Date('2037-12-15'),
  outstanding: 4500n,
  billingTimezone: 'America/New_York',
  gracePeriodDays: 7,
  autopay: false,
});
const card = {
  id: 'card-1',
  orgId: 'org',
  familyId: 'family-1',
  currency: 'USD',
  last4: '4242',
  expMonth: 12,
  expYear: 2037,
  billingTimezone: null,
};

beforeEach(() => {
  jest.resetAllMocks();
  enqueue.mockResolvedValue(true as never);
});

describe('sendCombinedPaymentReminders', () => {
  it('sends one reminder per family for everything due', async () => {
    await expect(
      sendCombinedPaymentReminders(
        db([bill('doc-1'), bill('doc-2'), bill('doc-3', 'account-2')]),
        logger,
        NOW,
      ),
    ).resolves.toBe(2);
    expect(enqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        familyId: 'family-of-account-1',
        amountMinor: 9000,
        documentIds: ['doc-1', 'doc-2'],
        documentId: null,
      }),
    );
    expect(enqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        familyId: 'family-of-account-2',
        amountMinor: 4500,
        documentId: 'doc-3',
      }),
    );
  });

  it('does not count a reminder that was already sent', async () => {
    enqueue.mockResolvedValue(false as never);
    await expect(
      sendCombinedPaymentReminders(db([bill('doc-1')]), logger, NOW),
    ).resolves.toBe(0);
  });

  it('still reminds the other families when one fails', async () => {
    enqueue.mockRejectedValueOnce(new Error('offline'));
    await expect(
      sendCombinedPaymentReminders(
        db([bill('doc-1'), bill('doc-2', 'account-2')]),
        logger,
        NOW,
      ),
    ).resolves.toBe(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('account-1'));
  });
});

describe('sendCardExpiryReminders', () => {
  it('names the expiring card, with UTC when the organization has no timezone', async () => {
    await expect(sendCardExpiryReminders(db([card]), logger, NOW)).resolves.toBe(1);
    expect(enqueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        verb: 'billing.card.expiring',
        cardLast4: '4242',
        dedupeKey: expect.stringContaining('billing_notice:card_expiring:card-1:'),
      }),
    );
  });

  it('says nothing about a card that is good for longer', async () => {
    await expect(
      sendCardExpiryReminders(db([{ ...card, expYear: 2039 }]), logger, NOW),
    ).resolves.toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('carries on after a card that fails', async () => {
    enqueue.mockRejectedValueOnce(new Error('offline'));
    await expect(
      sendCardExpiryReminders(db([card, { ...card, id: 'card-2' }]), logger, NOW),
    ).resolves.toBe(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('card-1'));
  });
});
