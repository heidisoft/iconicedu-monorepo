import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type { ManualPaymentProvider } from './manual-payment-provider';
import { FamilyPaymentObservers, PaidCheckoutObservers } from './paid-checkout-observers';
import { PaymentProvidersService } from './payment-providers.service';
import type { StripeConnectEvent } from './stripe/stripe-connect.gateway';
import type { StripePaymentProvider } from './stripe/stripe-payment-provider';
import { recordSavedPaymentMethod } from './verified-family-payment';
import { recordVerifiedBookingPayment } from './verified-booking-payment';

jest.mock('./verified-family-payment', () => ({ recordSavedPaymentMethod: jest.fn() }));
jest.mock('./verified-booking-payment', () => ({
  recordVerifiedBookingPayment: jest.fn(),
}));

const event = {
  id: 'evt_1',
  type: 'checkout.session.completed',
  accountId: 'acct_org',
  paidBookingCheckout: {
    attemptId: 'attempt-1',
    sessionId: 'cs_1',
    paymentIntentId: 'pi_1',
    amountMinor: 4500,
    currency: 'USD',
  },
  savedPaymentMethod: {
    methodId: 'method-1',
    setupSessionId: 'cs_1',
    paymentIntentId: 'pi_1',
  },
} as StripeConnectEvent;

describe('a booking payment that also saves the card', () => {
  const card = { paymentMethodId: 'pm_1' };
  const gateway = { readPaymentCard: jest.fn() };
  const settled = jest.fn();
  const prisma = {
    $executeRaw: jest.fn(),
    paymentProviderEvent: {
      findUnique: jest.fn().mockResolvedValue({ processedAt: null }),
      update: jest.fn(),
    },
  };

  function service() {
    const observers = new PaidCheckoutObservers();
    observers.register({ onVerifiedCheckout: settled });
    return new PaymentProvidersService(
      prisma as unknown as PrismaService,
      { gateway } as unknown as StripePaymentProvider,
      {} as ManualPaymentProvider,
      observers,
    );
  }

  beforeEach(() => jest.clearAllMocks());

  it('settles the booking once and saves the card it was paid with', async () => {
    gateway.readPaymentCard.mockResolvedValue(card);
    await service().handleStripeEvent(event);
    expect(recordVerifiedBookingPayment).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(recordSavedPaymentMethod).toHaveBeenCalledWith(
      prisma,
      'acct_org',
      event.savedPaymentMethod,
      card,
    );
    expect(prisma.paymentProviderEvent.update).toHaveBeenCalledTimes(1);
  });

  it('settles a bill or credit payment and saves its card too', async () => {
    gateway.readPaymentCard.mockResolvedValue(card);
    const paid = jest.fn();
    const families = new FamilyPaymentObservers();
    families.register({ onFamilyPayment: paid });
    const familyPayment = { outcome: 'paid', paymentId: 'payment-1' };
    await new PaymentProvidersService(
      { ...prisma, $transaction: jest.fn() } as unknown as PrismaService,
      { gateway } as unknown as StripePaymentProvider,
      {} as ManualPaymentProvider,
      undefined,
      undefined,
      families,
    ).handleStripeEvent({
      ...event,
      paidBookingCheckout: undefined,
      familyPayment,
    } as StripeConnectEvent);
    expect(paid).toHaveBeenCalledTimes(1);
    expect(recordSavedPaymentMethod).toHaveBeenCalledTimes(1);
  });

  it('still settles the booking when the card cannot be saved, and lets Stripe retry', async () => {
    gateway.readPaymentCard.mockRejectedValue(new Error('Stripe is down'));
    await expect(service().handleStripeEvent(event)).rejects.toThrow('Stripe is down');
    expect(settled).toHaveBeenCalledWith('attempt-1');
    expect(prisma.paymentProviderEvent.update).not.toHaveBeenCalled();
  });
});
