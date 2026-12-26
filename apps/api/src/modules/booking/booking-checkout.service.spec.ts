import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { AUTOPAY_CONSENT_TEXT } from '@iconicedu/shared-types';
import { PaidCheckoutObservers } from '@iconicedu/api/modules/payments/paid-checkout-observers';
import type { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { confirmationBlocker } from './booking-checkout-settlement';
import {
  BookingCheckoutService,
  checkoutSessionExpiry,
} from './booking-checkout.service';
import type { ClassroomProvisioningService } from './classroom-provisioning.service';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn().mockResolvedValue('staff-1'),
}));
jest.mock('./booking-checkout.repository', () => ({
  prepareBookingCheckout: jest.fn(),
  attachBookingCheckoutSession: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@iconicedu/api/modules/billing/credit-ledger.repository', () => ({
  ensureBillingAccount: jest.fn().mockResolvedValue({ id: 'account-1', currency: 'USD' }),
}));
jest.mock('@iconicedu/api/modules/billing/card-fee', () => ({
  ...jest.requireActual('@iconicedu/api/modules/billing/card-fee'),
  readCardFeePolicy: jest.fn().mockResolvedValue(null),
}));
jest.mock('./booking-checkout-settlement', () => ({
  ...jest.requireActual('./booking-checkout-settlement'),
  settleVerifiedCheckout: jest.fn(),
}));

const repository = require('./booking-checkout.repository') as {
  prepareBookingCheckout: jest.Mock;
  attachBookingCheckoutSession: jest.Mock;
};
const cardFees = require('@iconicedu/api/modules/billing/card-fee') as {
  readCardFeePolicy: jest.Mock;
};
const settlement = require('./booking-checkout-settlement') as {
  settleVerifiedCheckout: jest.Mock;
};

const now = new Date('2027-02-01T10:00:00.000Z');
const minutes = (count: number) => new Date(now.getTime() + count * 60_000);

describe('checkout session expiry', () => {
  it('stays open at least as long as Stripe requires, even past a short hold', () => {
    expect(checkoutSessionExpiry(minutes(20), now)).toEqual(minutes(31));
  });
  it('ends with a longer hold, and never beyond Stripe’s limit', () => {
    expect(checkoutSessionExpiry(minutes(90), now)).toEqual(minutes(90));
    expect(checkoutSessionExpiry(minutes(48 * 60), now)).toEqual(minutes(23 * 60));
  });
});

describe('confirmation blocker', () => {
  const ready = {
    holdStatus: 'held',
    holdExpiresAt: minutes(20),
    holdQuoteVersion: 'a',
    attemptQuoteVersion: 'a',
    paymentOption: 'lesson_credit',
    firstLessonAt: '2027-02-20T10:00:00.000Z',
    noticeDays: 7,
    tutorTimezone: 'UTC',
    now,
  };
  it('confirms a held, unchanged quote with the tutor’s notice', () => {
    expect(confirmationBlocker(ready)).toBeNull();
  });
  it('keeps payment as credit at the expiry boundary before the sweep runs', () => {
    expect(confirmationBlocker({ ...ready, holdExpiresAt: now })).toBe('hold_not_held');
  });
  it('keeps the money as credit when the hold is gone, changed or too soon', () => {
    expect(confirmationBlocker({ ...ready, holdStatus: 'expired' })).toBe(
      'hold_not_held',
    );
    expect(confirmationBlocker({ ...ready, holdStatus: 'released' })).toBe(
      'hold_not_held',
    );
    expect(confirmationBlocker({ ...ready, attemptQuoteVersion: 'b' })).toBe(
      'quote_changed',
    );
    expect(
      confirmationBlocker({ ...ready, firstLessonAt: '2027-02-03T10:00:00.000Z' }),
    ).toBe('notice_too_short');
  });
});

describe('BookingCheckoutService', () => {
  const gateway = {
    createBookingCheckoutSession: jest.fn(),
    openCheckoutSession: jest.fn(),
    expireCheckoutSession: jest.fn(),
    ensureCustomer: jest.fn(),
  };
  const prisma = {
    bookingCheckoutAttempt: {
      findUniqueOrThrow: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    bookingHold: {
      findUniqueOrThrow: jest.fn(),
      findFirst: jest.fn().mockResolvedValue({ currency: 'USD' }),
    },
    orgPaymentProvider: { findUnique: jest.fn() },
    orgBillingSetting: { findFirst: jest.fn().mockResolvedValue(null) },
    familyBillingAccount: { findUnique: jest.fn() },
    familyPaymentMethod: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    $transaction: jest.fn((run: (tx: unknown) => unknown) => run({})),
  };
  const payments = { requireStripeCheckoutAccount: jest.fn(), checkoutClient: jest.fn() };
  const classrooms = { provisionNow: jest.fn() };
  const observers = new PaidCheckoutObservers();
  const input = { quoteVersion: 'f'.repeat(64), returnPath: '/iconic/book' };

  function service(withGateway = true) {
    return new BookingCheckoutService(
      prisma as unknown as PrismaService,
      payments as unknown as PaymentProvidersService,
      { gateway: withGateway ? gateway : null } as unknown as StripePaymentProvider,
      observers,
      classrooms as unknown as ClassroomProvisioningService,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.WEB_URL = 'https://academy.example.invalid';
    payments.requireStripeCheckoutAccount.mockResolvedValue('acct_org');
    payments.checkoutClient.mockResolvedValue(null);
    prisma.bookingCheckoutAttempt.findUniqueOrThrow.mockResolvedValue({
      id: 'attempt-1',
      payerAccountId: 'guardian-1',
      amountMinor: 4500n,
      currency: 'USD',
    });
    prisma.familyPaymentMethod.create.mockResolvedValue({ id: 'method-1' });
    gateway.ensureCustomer.mockResolvedValue('cus_new');
    prisma.bookingHold.findUniqueOrThrow.mockResolvedValue({
      expiresAt: minutes(20),
      billingFamilyId: 'family-1',
      currency: 'USD',
    });
    prisma.familyBillingAccount.findUnique.mockResolvedValue(null);
    prisma.familyPaymentMethod.findFirst.mockResolvedValue(null);
    prisma.orgPaymentProvider.findUnique.mockResolvedValue({
      applicationFeeBasisPoints: 0,
    });
  });

  afterAll(() => delete process.env.WEB_URL);

  it('shows the held quote’s discounts and tax on the payment page (ADR-009)', async () => {
    const start = '2027-01-05T17:00:00.000Z';
    prisma.bookingHold.findUniqueOrThrow.mockResolvedValue({
      id: 'hold-1',
      status: 'held',
      expiresAt: minutes(20),
      billingFamilyId: 'family-1',
      currency: 'USD',
      paymentOption: 'lesson_credit',
      quoteVersion: 'q1',
      firstPurchase: 'first_lesson',
      quote: {
        lessons: [{ startAt: start, endAt: start, priceMinor: 4500, taxMinor: 409 }],
        firstPurchaseOptions: [
          {
            option: 'first_lesson',
            coveredLessonStarts: [start],
            availableCreditAppliedMinor: 0,
          },
        ],
        pricing: [
          {
            startAt: start,
            billingDate: '2027-01-05',
            pricingVersion: 'v1',
            snapshot: {
              discountMinor: 500,
              discounts: [
                {
                  settingId: 's1',
                  scope: 'family',
                  label: 'Sibling',
                  discountMinor: 500,
                },
              ],
              taxMinor: 409,
              taxLabel: 'GST',
            },
          },
        ],
      },
    });
    repository.prepareBookingCheckout.mockResolvedValue({
      id: 'attempt-1',
      stripeSessionId: null,
    });
    gateway.createBookingCheckoutSession.mockResolvedValue({
      id: 'cs_1',
      url: 'https://x',
    });

    await service().start('user-1', 'org-1', 'hold-1', input);

    expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({
        breakdown: {
          discounts: [{ label: 'Sibling', amountMinor: 500 }],
          taxMinor: 409,
          taxLabel: 'GST',
        },
      }),
    );
  });

  it('opens one Stripe payment for the held quote and records its session', async () => {
    repository.prepareBookingCheckout.mockResolvedValue({
      id: 'attempt-1',
      stripeSessionId: null,
    });
    gateway.createBookingCheckoutSession.mockResolvedValue({
      id: 'cs_1',
      url: 'https://checkout.stripe.test/cs_1',
    });
    await expect(service().start('user-1', 'org-1', 'hold-1', input)).resolves.toEqual({
      kind: 'redirect',
      url: 'https://checkout.stripe.test/cs_1',
    });
    expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptId: 'attempt-1',
        accountId: 'acct_org',
        amountMinor: 4500,
        currency: 'USD',
        successUrl:
          'https://academy.example.invalid/iconic/book?checkout=success&hold=hold-1',
        cancelUrl:
          'https://academy.example.invalid/iconic/book?checkout=cancelled&hold=hold-1',
      }),
    );
    expect(repository.attachBookingCheckoutSession).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ attemptId: 'attempt-1', stripeSessionId: 'cs_1' }),
    );
  });

  it('fixes the card fee on the attempt and shows it with its tax (ADR-035)', async () => {
    const policy = {
      currency: 'USD',
      rateBasisPoints: 290,
      fixedMinor: 30,
      taxBasisPoints: 1000,
      taxInclusive: false,
      taxLabel: 'GST',
    };
    cardFees.readCardFeePolicy.mockResolvedValueOnce(policy);
    repository.prepareBookingCheckout.mockResolvedValue({
      id: 'attempt-1',
      stripeSessionId: null,
    });
    prisma.bookingCheckoutAttempt.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'attempt-1',
      payerAccountId: 'guardian-1',
      amountMinor: 4500n,
      cardFeeMinor: 161n,
      cardFeeTaxMinor: 16n,
      currency: 'USD',
    });
    gateway.createBookingCheckoutSession.mockResolvedValue({
      id: 'cs_1',
      url: 'https://x',
    });

    await service().start('user-1', 'org-1', 'hold-1', input);

    expect(cardFees.readCardFeePolicy).toHaveBeenCalledWith(prisma, 'org-1', 'USD');
    expect(repository.prepareBookingCheckout).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ cardFee: policy }),
    );
    expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({
        amountMinor: 4500,
        cardFeeLines: [
          { name: 'Card processing fee', amountMinor: 161 },
          { name: 'GST on card processing fee', amountMinor: 16 },
        ],
      }),
    );
  });

  it('offers the card the family saved on this organization’s account', async () => {
    repository.prepareBookingCheckout.mockResolvedValue({
      id: 'attempt-1',
      stripeSessionId: null,
    });
    prisma.familyBillingAccount.findUnique.mockResolvedValue({ id: 'account-1' });
    prisma.familyPaymentMethod.findFirst.mockResolvedValue({
      stripeCustomerId: 'cus_family',
    });
    gateway.createBookingCheckoutSession.mockResolvedValue({
      id: 'cs_1',
      url: 'https://x',
    });
    await service().start('user-1', 'org-1', 'hold-1', input);
    expect(prisma.familyBillingAccount.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orgId_familyId_currency: {
            orgId: 'org-1',
            familyId: 'family-1',
            currency: 'USD',
          },
        },
      }),
    );
    expect(prisma.familyPaymentMethod.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          billingAccountId: 'account-1',
          stripeAccountId: 'acct_org',
          status: 'active',
        }),
      }),
    );
    expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'cus_family' }),
    );
  });

  it('lets Checkout create a customer when the family has no saved card', async () => {
    repository.prepareBookingCheckout.mockResolvedValue({
      id: 'attempt-1',
      stripeSessionId: null,
    });
    gateway.createBookingCheckoutSession.mockResolvedValue({
      id: 'cs_1',
      url: 'https://x',
    });
    await service().start('user-1', 'org-1', 'hold-1', {
      ...input,
      payerEmail: 'parent@example.invalid',
    });
    expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: undefined,
        customerEmail: 'parent@example.invalid',
      }),
    );
  });

  it('takes no platform fee on the payment (ADR-030)', async () => {
    repository.prepareBookingCheckout.mockResolvedValue({
      id: 'attempt-1',
      stripeSessionId: null,
    });
    gateway.createBookingCheckoutSession.mockResolvedValue({
      id: 'cs_1',
      url: 'https://x',
      clientSecret: null,
    });
    await service().start('user-1', 'org-1', 'hold-1', input);
    const [sessionInput] = gateway.createBookingCheckoutSession.mock.calls[0]!;
    expect(sessionInput).not.toHaveProperty('applicationFeeMinor');
    expect(repository.attachBookingCheckoutSession.mock.calls[0]![1]).not.toHaveProperty(
      'applicationFeeMinor',
    );
  });

  it('returns the same payment page to a repeated click, and refuses a closed one', async () => {
    repository.prepareBookingCheckout.mockResolvedValue({
      id: 'attempt-1',
      stripeSessionId: 'cs_1',
    });
    gateway.openCheckoutSession.mockResolvedValueOnce({
      id: 'cs_1',
      url: 'https://checkout.stripe.test/cs_1',
      clientSecret: null,
    });
    await expect(service().start('user-1', 'org-1', 'hold-1', input)).resolves.toEqual({
      kind: 'redirect',
      url: 'https://checkout.stripe.test/cs_1',
    });
    gateway.openCheckoutSession.mockResolvedValueOnce(null);
    await expect(
      service().start('user-1', 'org-1', 'hold-1', input),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(gateway.createBookingCheckoutSession).not.toHaveBeenCalled();
  });

  describe('the payment form on our own page (ADR-030)', () => {
    const client = {
      publishableKey: 'pk_test_platform0123456789',
      stripeAccount: 'acct_org',
    };
    const inPage = { ...input, ui: 'in_page' as const };

    beforeEach(() =>
      repository.prepareBookingCheckout.mockResolvedValue({
        id: 'attempt-1',
        stripeSessionId: null,
      }),
    );

    it('opens the form with the session secret and the key to load it with', async () => {
      payments.checkoutClient.mockResolvedValue(client);
      gateway.createBookingCheckoutSession.mockResolvedValue({
        id: 'cs_1',
        url: null,
        clientSecret: 'cs_1_secret_x',
      });
      await expect(service().start('user-1', 'org-1', 'hold-1', inPage)).resolves.toEqual(
        {
          kind: 'in_page',
          sessionId: 'cs_1',
          clientSecret: 'cs_1_secret_x',
          publishableKey: client.publishableKey,
          stripeAccount: 'acct_org',
        },
      );
      expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({ ui: 'in_page' }),
      );
    });

    it('sends the family to Stripe’s page when the form has no key to load with', async () => {
      payments.checkoutClient.mockResolvedValue(null);
      gateway.createBookingCheckoutSession.mockResolvedValue({
        id: 'cs_1',
        url: 'https://checkout.stripe.test/cs_1',
        clientSecret: null,
      });
      await expect(service().start('user-1', 'org-1', 'hold-1', inPage)).resolves.toEqual(
        {
          kind: 'redirect',
          url: 'https://checkout.stripe.test/cs_1',
        },
      );
      expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({ ui: 'hosted' }),
      );
    });

    it('replaces an open hosted page when the family now pays on our page', async () => {
      payments.checkoutClient.mockResolvedValue(client);
      repository.prepareBookingCheckout.mockResolvedValue({
        id: 'attempt-1',
        stripeSessionId: 'cs_hosted',
      });
      gateway.openCheckoutSession.mockResolvedValue({
        id: 'cs_hosted',
        url: 'https://checkout.stripe.test/cs_hosted',
        clientSecret: null,
      });
      gateway.expireCheckoutSession.mockResolvedValue(true);
      gateway.createBookingCheckoutSession.mockResolvedValue({
        id: 'cs_form',
        url: null,
        clientSecret: 'cs_form_secret_x',
      });
      await expect(
        service().start('user-1', 'org-1', 'hold-1', inPage),
      ).resolves.toMatchObject({
        kind: 'in_page',
        sessionId: 'cs_form',
      });
      expect(gateway.expireCheckoutSession).toHaveBeenCalledWith({
        accountId: 'acct_org',
        sessionId: 'cs_hosted',
      });
      expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({ ui: 'in_page', replacesSessionId: 'cs_hosted' }),
      );
    });

    it('refuses to replace a page that was just paid', async () => {
      payments.checkoutClient.mockResolvedValue(client);
      repository.prepareBookingCheckout.mockResolvedValue({
        id: 'attempt-1',
        stripeSessionId: 'cs_hosted',
      });
      gateway.openCheckoutSession.mockResolvedValue({
        id: 'cs_hosted',
        url: 'https://checkout.stripe.test/cs_hosted',
        clientSecret: null,
      });
      gateway.expireCheckoutSession.mockResolvedValue(false);
      await expect(
        service().start('user-1', 'org-1', 'hold-1', inPage),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(gateway.createBookingCheckoutSession).not.toHaveBeenCalled();
    });
  });

  describe('autopay accepted with the booking payment', () => {
    const accepted = { ...input, autopayConsentText: AUTOPAY_CONSENT_TEXT };
    const opened = (stripeSessionId: string | null) =>
      repository.prepareBookingCheckout.mockResolvedValue({
        id: 'attempt-1',
        stripeSessionId,
      });

    beforeEach(() =>
      gateway.createBookingCheckoutSession.mockResolvedValue({
        id: 'cs_2',
        url: 'https://checkout.stripe.test/cs_2',
      }),
    );

    it('saves the card with the payment, recording who accepted which terms', async () => {
      opened(null);
      await service().start('user-1', 'org-1', 'hold-1', accepted);
      expect(prisma.familyPaymentMethod.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            stripeCustomerId: 'cus_new',
            autopayConsentedByAccountId: 'guardian-1',
            autopayConsentText: AUTOPAY_CONSENT_TEXT,
          }),
        }),
      );
      expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({ customerId: 'cus_new', saveCardMethodId: 'method-1' }),
      );
      expect(prisma.familyPaymentMethod.update).toHaveBeenCalledWith({
        where: { id: 'method-1' },
        data: { stripeSetupSessionId: 'cs_2' },
      });
    });

    it('refuses other wording before starting a payment', async () => {
      await expect(
        service().start('user-1', 'org-1', 'hold-1', {
          ...input,
          autopayConsentText: 'ok',
        }),
      ).rejects.toThrow('terms have changed');
      expect(repository.prepareBookingCheckout).not.toHaveBeenCalled();
    });

    it('replaces the open page when autopay is added after it was opened', async () => {
      opened('cs_1');
      gateway.expireCheckoutSession.mockResolvedValue(true);
      await expect(
        service().start('user-1', 'org-1', 'hold-1', accepted),
      ).resolves.toEqual({ kind: 'redirect', url: 'https://checkout.stripe.test/cs_2' });
      expect(gateway.expireCheckoutSession).toHaveBeenCalledWith({
        accountId: 'acct_org',
        sessionId: 'cs_1',
      });
      expect(repository.attachBookingCheckoutSession).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ stripeSessionId: 'cs_2', replacesSessionId: 'cs_1' }),
      );
    });

    it('drops the consent and the page when autopay is unticked again', async () => {
      opened('cs_1');
      prisma.familyPaymentMethod.findFirst.mockResolvedValueOnce({ id: 'method-0' });
      gateway.expireCheckoutSession.mockResolvedValue(true);
      await service().start('user-1', 'org-1', 'hold-1', input);
      expect(prisma.familyPaymentMethod.update).toHaveBeenCalledWith({
        where: { id: 'method-0' },
        data: expect.objectContaining({ status: 'removed', autopayConsentedAt: null }),
      });
      expect(gateway.createBookingCheckoutSession).toHaveBeenCalledWith(
        expect.not.objectContaining({ saveCardMethodId: expect.anything() }),
      );
    });

    it('never opens a second payment when the first page was already paid', async () => {
      opened('cs_1');
      gateway.expireCheckoutSession.mockResolvedValue(false);
      await expect(
        service().start('user-1', 'org-1', 'hold-1', accepted),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(gateway.createBookingCheckoutSession).not.toHaveBeenCalled();
    });
  });

  it('refuses return paths off the web app before touching Stripe', async () => {
    await expect(
      service().start('user-1', 'org-1', 'hold-1', {
        ...input,
        returnPath: '//evil.example',
      }),
    ).rejects.toThrow('Return path');
    expect(repository.prepareBookingCheckout).not.toHaveBeenCalled();
  });

  it('is unavailable without Stripe', async () => {
    await expect(
      service(false).start('user-1', 'org-1', 'hold-1', input),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('provisions the classroom once a payment confirms the booking', async () => {
    settlement.settleVerifiedCheckout.mockResolvedValue({
      outcome: 'confirmed',
      attemptId: 'attempt-1',
      orgId: 'org-1',
      enrollmentId: 'enrollment-1',
      unreservedLessonCount: 0,
      alreadySettled: false,
    });
    await service().settle('attempt-1');
    expect(classrooms.provisionNow).toHaveBeenCalledWith(
      'org-1',
      'enrollment-1',
      'checkout-settlement',
    );

    classrooms.provisionNow.mockClear();
    settlement.settleVerifiedCheckout.mockResolvedValue({
      outcome: 'credit_only',
      attemptId: 'attempt-2',
      orgId: 'org-1',
      alreadySettled: false,
    });
    await service().settle('attempt-2');
    expect(classrooms.provisionNow).not.toHaveBeenCalled();
  });

  it('settles from the webhook through the observer it registers', async () => {
    settlement.settleVerifiedCheckout.mockResolvedValue(null);
    const checkout = service();
    checkout.onModuleInit();
    await observers.notify('attempt-9');
    expect(settlement.settleVerifiedCheckout).toHaveBeenCalledWith(prisma, 'attempt-9');
  });

  it('sweeps unsettled payments and records why one failed', async () => {
    prisma.bookingCheckoutAttempt.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    settlement.settleVerifiedCheckout
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('database unavailable'));
    await expect(service().settleDue()).resolves.toEqual({
      due: 2,
      settled: 1,
      failed: 1,
    });
    expect(prisma.bookingCheckoutAttempt.update).toHaveBeenCalledWith({
      where: { id: 'b' },
      data: {
        settlementAttempts: { increment: 1 },
        settlementLastError: 'database unavailable',
      },
    });
  });
});

describe('checkout exceptions', () => {
  it('names what staff must do for each paid checkout', async () => {
    const verified = new Date('2027-02-01T10:00:00.000Z');
    const row = {
      holdId: 'hold',
      payerAccountId: 'payer',
      amountMinor: 4500n,
      currency: 'USD',
      paymentVerifiedAt: verified,
      enrollmentId: null,
      unreservedLessonCount: 0,
      settlementAttempts: 0,
      settlementLastError: null,
      stripePaymentIntentId: 'pi_1',
    };
    const findMany = jest.fn().mockResolvedValue([
      {
        ...row,
        id: 'a',
        settledAt: null,
        settlementOutcome: null,
        settlementAttempts: 3,
      },
      { ...row, id: 'b', settledAt: verified, settlementOutcome: 'credit_only' },
      {
        ...row,
        id: 'c',
        settledAt: verified,
        settlementOutcome: 'confirmed',
        enrollmentId: 'enrollment',
        unreservedLessonCount: 1,
      },
    ]);
    const checkout = new BookingCheckoutService(
      { bookingCheckoutAttempt: { findMany } } as unknown as PrismaService,
      {} as PaymentProvidersService,
      { gateway: null } as unknown as StripePaymentProvider,
      new PaidCheckoutObservers(),
      {} as ClassroomProvisioningService,
    );
    const { exceptions } = await checkout.listExceptions('user', 'org-1');
    expect(exceptions.map((item) => [item.attemptId, item.kind])).toEqual([
      ['a', 'settlement_failed'],
      ['b', 'paid_after_hold_ended'],
      ['c', 'lessons_not_reserved'],
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ orgId: 'org-1' }) }),
    );
  });
});

describe('PaidCheckoutObservers', () => {
  it('does not let one failing observer stop the webhook or the others', async () => {
    const observers = new PaidCheckoutObservers();
    const second = jest.fn().mockResolvedValue(undefined);
    observers.register({ onVerifiedCheckout: () => Promise.reject(new Error('boom')) });
    observers.register({ onVerifiedCheckout: second });
    await expect(observers.notify('attempt-1')).resolves.toBeUndefined();
    expect(second).toHaveBeenCalledWith('attempt-1');
  });
});
