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

// Stripe is mocked above: the organization's key only selects the client.
const gateway = new StripeSdkConnectGateway({
  apiKeyForAccount: () => Promise.resolve('rk_test_fixture'),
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

it('takes no platform fee on a booking payment (ADR-030)', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_fixture',
    url: 'https://checkout.example.invalid',
  });
  await gateway.createBookingCheckoutSession(input(40));
  const params = mockCreate.mock.calls[0]![0] as Record<string, unknown>;
  expect(JSON.stringify(params)).not.toContain('application_fee');
  expect(params.payment_intent_data).toBeUndefined();
});

describe('the payment form on our own page (ADR-030)', () => {
  it('makes an elements session that returns to the success page', async () => {
    mockCreate.mockResolvedValue({
      id: 'cs_form',
      url: null,
      client_secret: 'cs_form_secret',
    });
    await expect(
      gateway.createBookingCheckoutSession({ ...input(40), ui: 'in_page' }),
    ).resolves.toEqual({ id: 'cs_form', url: null, clientSecret: 'cs_form_secret' });
    const [params, options] = mockCreate.mock.calls[0]!;
    expect(params).toMatchObject({
      ui_mode: 'elements',
      return_url: 'https://academy.example.invalid/success',
    });
    expect(params).not.toHaveProperty('success_url');
    expect(params).not.toHaveProperty('cancel_url');
    // Never the same request as the hosted page for this attempt.
    expect(options).toMatchObject({
      idempotencyKey: 'booking-checkout:attempt-a:in-page',
    });
  });

  it('keeps the hosted page by default', async () => {
    mockCreate.mockResolvedValue({
      id: 'cs_hosted',
      url: 'https://checkout.example.invalid',
    });
    await expect(gateway.createBookingCheckoutSession(input(40))).resolves.toEqual({
      id: 'cs_hosted',
      url: 'https://checkout.example.invalid',
      clientSecret: null,
    });
    expect(mockCreate.mock.calls[0]![0]).toMatchObject({
      success_url: 'https://academy.example.invalid/success',
      cancel_url: 'https://academy.example.invalid/cancel',
    });
    expect(mockCreate.mock.calls[0]![0]).not.toHaveProperty('ui_mode');
  });

  it('refuses a session Stripe returned without what its page needs', async () => {
    mockCreate.mockResolvedValue({ id: 'cs_form', url: null, client_secret: null });
    await expect(
      gateway.createBookingCheckoutSession({ ...input(40), ui: 'in_page' }),
    ).rejects.toThrow('without a way to open it');
  });

  it('leaves the hosted page’s card setup text off our own form', async () => {
    mockCreate.mockResolvedValue({
      id: 'cs_setup',
      url: null,
      client_secret: 'seti_secret',
    });
    await gateway.createSetupSession({
      methodId: 'method-a',
      accountId: 'acct_fixture',
      customerId: 'cus_fixture',
      currency: 'USD',
      successUrl: 'https://academy.example.invalid/success',
      cancelUrl: 'https://academy.example.invalid/cancel',
      ui: 'in_page',
    });
    expect(mockCreate.mock.calls[0]![0]).toMatchObject({
      mode: 'setup',
      ui_mode: 'elements',
    });
    expect(mockCreate.mock.calls[0]![0]).not.toHaveProperty('custom_text');
  });

  it('reopens a session as the page it was made for', async () => {
    const page = { accountId: 'acct_fixture', sessionId: 'cs_fixture' };
    mockRetrieve.mockResolvedValueOnce({
      id: 'cs_fixture',
      status: 'open',
      url: null,
      client_secret: 's',
    });
    await expect(gateway.openCheckoutSession(page)).resolves.toEqual({
      id: 'cs_fixture',
      url: null,
      clientSecret: 's',
    });
    mockRetrieve.mockResolvedValueOnce({
      id: 'cs_fixture',
      status: 'open',
      url: 'https://x',
      client_secret: 's',
    });
    await expect(gateway.openCheckoutSession(page)).resolves.toEqual({
      id: 'cs_fixture',
      url: 'https://x',
      clientSecret: null,
    });
    mockRetrieve.mockResolvedValueOnce({ id: 'cs_fixture', status: 'complete' });
    await expect(gateway.openCheckoutSession(page)).resolves.toBeNull();
  });

  it('opens a short-lived, card-only form test that belongs to no family (TASK-020)', async () => {
    mockCreate.mockResolvedValue({ id: 'cs_form', client_secret: 'cs_form_secret' });
    const before = Math.floor(Date.now() / 1000);
    await expect(
      gateway.createFormTestSession({ accountId: 'acct_fixture' }),
    ).resolves.toEqual({ id: 'cs_form', url: null, clientSecret: 'cs_form_secret' });
    const [params, options] = mockCreate.mock.calls[0]! as [
      Record<string, unknown>,
      unknown,
    ];
    expect(params).toMatchObject({
      mode: 'setup',
      ui_mode: 'elements',
      allowed_payment_method_types: ['card'],
    });
    expect(params.expires_at).toBeGreaterThanOrEqual(before + 30 * 60);
    expect(params.customer).toBeUndefined();
    // No family metadata: a card saved through the test is never stored.
    expect(
      savedPaymentMethodEvent({
        type: 'checkout.session.completed',
        account: 'acct_fixture',
        data: { object: { ...params, setup_intent: 'seti_1' } },
      } as unknown as Stripe.Event),
    ).toBeUndefined();
    expect(options).toBeUndefined();
  });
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

it('refunds part of a payment on the organization’s account with a stable key', async () => {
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
    }),
    { idempotencyKey: 'credit-refund-portion:p1' },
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
    { idempotencyKey: 'booking-checkout:attempt-a' },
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

it('saves the card for later charges only when the family chose to keep it', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_fixture',
    url: 'https://checkout.example.invalid',
  });
  await gateway.createBookingCheckoutSession(input(40));
  await gateway.createBookingCheckoutSession({
    ...input(40),
    adaptivePricing: true,
    saveCardMethodId: 'method-a',
    replacesSessionId: 'cs_old',
  });
  const [plain, saving] = mockCreate.mock.calls;
  expect(JSON.stringify(plain)).not.toContain('setup_future_usage');
  expect(saving![0]).toMatchObject({
    allowed_payment_method_types: ['card'],
    payment_intent_data: { setup_future_usage: 'off_session' },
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

it('saves the card a bill or credit is paid with only when the family chose to', async () => {
  mockCreate.mockResolvedValue({
    id: 'cs_fixture',
    url: 'https://checkout.example.invalid',
  });
  const payment = {
    paymentId: '00000000-0000-4000-8000-000000000001',
    accountId: 'acct_fixture',
    customerId: 'cus_fixture',
    amountMinor: 4500,
    currency: 'USD',
    description: 'Lesson credit',
    successUrl: 'https://academy.example.invalid/success',
    cancelUrl: 'https://academy.example.invalid/cancel',
    adaptivePricing: true,
  };
  await gateway.createFamilyCheckoutSession(payment);
  await gateway.createFamilyCheckoutSession({ ...payment, saveCardMethodId: 'method-a' });
  const [plain, saving] = mockCreate.mock.calls;
  expect(JSON.stringify(plain)).not.toContain('setup_future_usage');
  expect(plain![0]).toMatchObject({ allowed_payment_method_types: ['card', 'link'] });
  expect(saving![0]).toMatchObject({
    customer: 'cus_fixture',
    allowed_payment_method_types: ['card'],
    payment_intent_data: {
      setup_future_usage: 'off_session',
      metadata: { family_payment_id: payment.paymentId, origin: 'checkout' },
    },
    adaptive_pricing: { enabled: false },
    metadata: {
      family_payment_id: payment.paymentId,
      family_payment_method_id: 'method-a',
    },
  });
});
