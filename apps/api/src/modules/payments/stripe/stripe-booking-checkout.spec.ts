import type Stripe from 'stripe';
import {
  paidBookingCheckout,
  savedPaymentMethodEvent,
  StripeSdkConnectGateway,
} from './stripe-connect.gateway';

const mockCreate = jest.fn();
const mockRefund = jest.fn();
const mockRetrieve = jest.fn();
const mockExpire = jest.fn();
jest.mock('stripe', () =>
  jest.fn(() => ({
    checkout: {
      sessions: { create: mockCreate, retrieve: mockRetrieve, expire: mockExpire },
    },
    refunds: { create: mockRefund },
  })),
);

const gateway = new StripeSdkConnectGateway({
  secretKey: 'test-fixture',
  clientId: null,
  webhookSecret: null,
});

function input(minutes: number) {
  return {
    attemptId: 'attempt-a',
    accountId: 'acct_fixture',
    customerId: 'cus_fixture',
    amountMinor: 4500,
    currency: 'USD',
    successUrl: 'https://academy.example.invalid/success',
    cancelUrl: 'https://academy.example.invalid/cancel',
    expiresAt: new Date(Date.now() + minutes * 60_000),
  };
}

beforeEach(() => {
  mockCreate.mockReset();
  mockRefund.mockReset();
  mockRetrieve.mockReset();
  mockExpire.mockReset();
});

it('charges the platform fee on the direct charge only when there is one', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_fixture',
    url: 'https://checkout.example.invalid',
  });
  await gateway.createBookingCheckoutSession({ ...input(40), applicationFeeMinor: 112 });
  await gateway.createBookingCheckoutSession({ ...input(40), applicationFeeMinor: 0 });
  const [withFee, withoutFee] = mockCreate.mock.calls.map(
    (call) => call[0] as Record<string, unknown>,
  );
  expect(withFee!.payment_intent_data).toEqual({ application_fee_amount: 112 });
  expect(withoutFee!.payment_intent_data).toBeUndefined();
});

it('offers the family’s saved card when there is a customer, and creates one otherwise', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_fixture',
    url: 'https://checkout.example.invalid',
  });
  await gateway.createBookingCheckoutSession(input(40));
  await gateway.createBookingCheckoutSession({ ...input(40), customerId: undefined });
  const [saved, fresh] = mockCreate.mock.calls.map(
    (call) => call[0] as Record<string, unknown>,
  );
  expect(saved).toMatchObject({
    customer: 'cus_fixture',
    saved_payment_method_options: { allow_redisplay_filters: ['always', 'limited'] },
  });
  expect(saved!.customer_creation).toBeUndefined();
  expect(fresh).toMatchObject({ customer_creation: 'always' });
  expect(fresh!.customer).toBeUndefined();
  expect(fresh!.saved_payment_method_options).toBeUndefined();
});

it('refunds part of a payment on the connected account with a stable key', async () => {
  mockRefund.mockResolvedValue({ id: 're_1', status: 'pending', failure_reason: null });
  await expect(
    gateway.createRefund({
      accountId: 'acct_fixture',
      paymentIntentId: 'pi_fixture',
      amountMinor: 2000,
      idempotencyKey: 'credit-refund-portion:p1',
      metadata: { credit_refund_portion_id: 'p1' },
    }),
  ).resolves.toEqual({ id: 're_1', status: 'pending', failureReason: null });
  expect(mockRefund).toHaveBeenCalledWith(
    expect.objectContaining({
      payment_intent: 'pi_fixture',
      amount: 2000,
      refund_application_fee: true,
    }),
    { stripeAccount: 'acct_fixture', idempotencyKey: 'credit-refund-portion:p1' },
  );
});

it('creates a direct Checkout session with a stable key and the accepted amount', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_fixture',
    url: 'https://checkout.example.invalid',
  });
  await expect(gateway.createBookingCheckoutSession(input(40))).resolves.toMatchObject({
    id: 'cs_fixture',
  });
  expect(mockCreate).toHaveBeenCalledWith(
    expect.objectContaining({
      customer: 'cus_fixture',
      allowed_payment_method_types: ['card', 'link'],
      client_reference_id: 'attempt-a',
      line_items: [
        expect.objectContaining({
          price_data: expect.objectContaining({ currency: 'usd', unit_amount: 4500 }),
        }),
      ],
    }),
    { stripeAccount: 'acct_fixture', idempotencyKey: 'booking-checkout:attempt-a' },
  );
});

it('lets Checkout create the customer for a first-time payer', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_fixture',
    url: 'https://checkout.example.invalid',
  });
  await gateway.createBookingCheckoutSession({
    ...input(40),
    customerId: undefined,
    customerEmail: 'parent@example.invalid',
  });
  const params = mockCreate.mock.calls[0]![0] as Record<string, unknown>;
  expect(params.customer).toBeUndefined();
  expect(params.customer_creation).toBe('always');
  expect(params.customer_email).toBe('parent@example.invalid');
});

it('rejects a hold expiry shorter than Stripe supports before calling Stripe', async () => {
  await expect(gateway.createBookingCheckoutSession(input(20))).rejects.toThrow(
    RangeError,
  );
  expect(mockCreate).not.toHaveBeenCalled();
});

it('only extracts paid booking sessions from connected account callbacks', () => {
  const attemptId = '00000000-0000-4000-8000-000000000001';
  const session = {
    id: 'cs_fixture',
    metadata: { booking_checkout_attempt_id: attemptId },
    client_reference_id: attemptId,
    mode: 'payment',
    payment_status: 'paid',
    amount_total: 4500,
    currency: 'usd',
    payment_intent: 'pi_fixture',
  };
  const callback = (overrides = {}, account = 'acct_fixture') =>
    ({
      type: 'checkout.session.completed',
      account,
      data: { object: { ...session, ...overrides } },
    }) as Stripe.Event;
  expect(paidBookingCheckout(callback())).toEqual({
    attemptId,
    sessionId: 'cs_fixture',
    paymentIntentId: 'pi_fixture',
    amountMinor: 4500,
    currency: 'USD',
  });
  expect(paidBookingCheckout(callback({ payment_status: 'unpaid' }))).toBeUndefined();
  expect(paidBookingCheckout(callback({ metadata: null }))).toBeUndefined();
  expect(paidBookingCheckout(callback({}, ''))).toBeUndefined();
});

it('turns on Adaptive Pricing only when the organization offers it', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_fixture',
    url: 'https://checkout.example.invalid',
  });
  await gateway.createBookingCheckoutSession({ ...input(40), adaptivePricing: true });
  await gateway.createBookingCheckoutSession(input(40));
  await gateway.createFamilyCheckoutSession({
    paymentId: '00000000-0000-4000-8000-000000000001',
    accountId: 'acct_fixture',
    amountMinor: 4500,
    currency: 'USD',
    description: 'Lesson credit',
    successUrl: 'https://academy.example.invalid/success',
    cancelUrl: 'https://academy.example.invalid/cancel',
    adaptivePricing: true,
  });
  const [booking, plain, family] = mockCreate.mock.calls.map(
    (call) => call[0] as Record<string, unknown>,
  );
  expect(booking!.adaptive_pricing).toEqual({ enabled: true });
  expect(plain!.adaptive_pricing).toBeUndefined();
  expect(family!.adaptive_pricing).toEqual({ enabled: true });
});

it('saves the card for later charges only when the family accepted autopay', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_fixture',
    url: 'https://checkout.example.invalid',
  });
  await gateway.createBookingCheckoutSession(input(40));
  await gateway.createBookingCheckoutSession({
    ...input(40),
    applicationFeeMinor: 112,
    adaptivePricing: true,
    saveCardMethodId: 'method-a',
    replacesSessionId: 'cs_old',
  });
  const [plain, saving] = mockCreate.mock.calls;
  expect(JSON.stringify(plain)).not.toContain('setup_future_usage');
  expect(saving![0]).toMatchObject({
    allowed_payment_method_types: ['card'],
    payment_intent_data: {
      application_fee_amount: 112,
      setup_future_usage: 'off_session',
    },
    adaptive_pricing: { enabled: false },
    metadata: {
      booking_checkout_attempt_id: 'attempt-a',
      family_payment_method_id: 'method-a',
    },
  });
  expect(saving![1]).toMatchObject({
    idempotencyKey: 'booking-checkout:attempt-a:method-a:cs_old',
  });
});

it('tells the family that saving a card charges nothing', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_setup',
    url: 'https://checkout.example.invalid',
  });
  await gateway.createSetupSession({
    methodId: 'method-a',
    accountId: 'acct_fixture',
    customerId: 'cus_fixture',
    currency: 'USD',
    successUrl: 'https://academy.example.invalid/success',
    cancelUrl: 'https://academy.example.invalid/cancel',
  });
  expect(mockCreate.mock.calls[0]![0]).toMatchObject({
    mode: 'setup',
    custom_text: { submit: { message: expect.stringContaining("won't be charged") } },
  });
});

it('closes a payment page once, and reports one already paid', async () => {
  const page = { accountId: 'acct_fixture', sessionId: 'cs_fixture' };
  mockRetrieve.mockResolvedValueOnce({ status: 'open' });
  await expect(gateway.expireCheckoutSession(page)).resolves.toBe(true);
  mockRetrieve.mockResolvedValueOnce({ status: 'expired' });
  await expect(gateway.expireCheckoutSession(page)).resolves.toBe(true);
  mockRetrieve.mockResolvedValueOnce({ status: 'complete' });
  await expect(gateway.expireCheckoutSession(page)).resolves.toBe(false);
  expect(mockExpire).toHaveBeenCalledTimes(1);
  // Paid between the read and the request.
  mockRetrieve
    .mockResolvedValueOnce({ status: 'open' })
    .mockResolvedValueOnce({ status: 'complete' });
  mockExpire.mockRejectedValueOnce(new Error('not open'));
  await expect(gateway.expireCheckoutSession(page)).resolves.toBe(false);
});

it('reads a saved card from a paid booking session, never from an unpaid one', () => {
  const methodId = '00000000-0000-4000-8000-000000000002';
  const callback = (payment_status: string) =>
    ({
      type: 'checkout.session.completed',
      account: 'acct_fixture',
      data: {
        object: {
          id: 'cs_fixture',
          mode: 'payment',
          payment_status,
          payment_intent: 'pi_fixture',
          metadata: { family_payment_method_id: methodId },
        },
      },
    }) as unknown as Stripe.Event;
  expect(savedPaymentMethodEvent(callback('paid'))).toEqual({
    methodId,
    setupSessionId: 'cs_fixture',
    paymentIntentId: 'pi_fixture',
  });
  expect(savedPaymentMethodEvent(callback('unpaid'))).toBeUndefined();
});
