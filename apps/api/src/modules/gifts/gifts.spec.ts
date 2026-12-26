import { getActivityEventDefinition } from '@iconicedu/api/lib/activity-feed/definitions/activity-definitions';
import {
  giftCheckoutLines,
  tutorGiftEvent,
} from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import { cleanGiftText, validateGiftSettings, validateMoment } from './gifts.service';

const render = (verb: string, payload: Record<string, unknown>) =>
  getActivityEventDefinition(verb)!.render({ payload } as never);

const GIFT_ID = '7d0f1c1e-2c62-4b8e-9d39-2d8a3e3f0b11';

function completed(
  overrides: Record<string, unknown> = {},
  type = 'checkout.session.completed',
) {
  return {
    id: 'evt_1',
    type,
    account: 'acct_1',
    data: {
      object: {
        mode: 'payment',
        payment_status: 'paid',
        client_reference_id: GIFT_ID,
        metadata: { tutor_gift_id: GIFT_ID },
        payment_intent: 'pi_1',
        amount_total: 2603,
        currency: 'usd',
        ...overrides,
      },
    },
  } as never;
}

describe('gift checkout (ADR-033)', () => {
  it('reads a paid gift session, and ignores anything that is not one', () => {
    expect(tutorGiftEvent(completed())).toEqual({
      giftId: GIFT_ID,
      paymentIntentId: 'pi_1',
      amountMinor: 2603,
      currency: 'USD',
    });
    expect(tutorGiftEvent(completed({ payment_status: 'unpaid' }))).toBeUndefined();
    expect(tutorGiftEvent(completed({ client_reference_id: 'other' }))).toBeUndefined();
    expect(
      tutorGiftEvent(completed({ metadata: { family_payment_id: GIFT_ID } })),
    ).toBeUndefined();
    expect(tutorGiftEvent(completed({}, 'checkout.session.expired'))).toBeUndefined();
  });

  it('shows the gift and the fee as separate lines', () => {
    const lines = giftCheckoutLines({
      giftId: GIFT_ID,
      accountId: 'acct_1',
      currency: 'USD',
      giftMinor: 2500,
      feeMinor: 103,
      tutorName: 'Ms Barbara',
      successUrl: 'https://app.test/ok',
      cancelUrl: 'https://app.test/back',
    });
    expect(
      lines.map((line) => [
        line.price_data.product_data.name,
        line.price_data.unit_amount,
      ]),
    ).toEqual([
      ['Gift for Ms Barbara', 2500],
      ['Processing fee, so your tutor receives the whole gift', 103],
    ]);
    expect(
      giftCheckoutLines({
        giftId: GIFT_ID,
        accountId: 'acct_1',
        currency: 'USD',
        giftMinor: 2500,
        feeMinor: 0,
        tutorName: 'Ms Barbara',
        successUrl: 'https://app.test/ok',
        cancelUrl: 'https://app.test/back',
      }),
    ).toHaveLength(1);
  });
});

describe('gift rules (ADR-033)', () => {
  const settings = {
    enabled: true,
    presetAmountsMinor: [5000, 1000, 1000],
    minAmountMinor: 500,
    maxAmountMinor: 50000,
    feeBasisPoints: 290,
    feeFixedMinor: 30,
  };

  it('sorts and de-duplicates suggested amounts, and keeps them in range', () => {
    expect(validateGiftSettings(settings).presetAmountsMinor).toEqual([1000, 5000]);
    expect(() =>
      validateGiftSettings({ ...settings, presetAmountsMinor: [100] }),
    ).toThrow('within the smallest and largest');
    expect(() => validateGiftSettings({ ...settings, feeBasisPoints: 1500 })).toThrow(
      'between 0% and 10%',
    );
    expect(() => validateGiftSettings({ ...settings, maxAmountMinor: 100 })).toThrow(
      'at least the smallest',
    );
  });

  it('accepts a moment of up to two months', () => {
    expect(
      validateMoment({ title: ' Vesak ', startsOn: '2027-05-10', endsOn: '2027-05-24' }),
    ).toMatchObject({
      title: 'Vesak',
      prompt: null,
    });
    expect(() =>
      validateMoment({ title: 'Long', startsOn: '2027-01-01', endsOn: '2027-04-01' }),
    ).toThrow('two months');
    expect(() =>
      validateMoment({
        title: 'Backwards',
        startsOn: '2027-02-01',
        endsOn: '2027-01-01',
      }),
    ).toThrow('on or after');
  });

  it('trims a card message and refuses contact details', () => {
    expect(cleanGiftText('  Happy Diwali!  ', 'A card message')).toBe('Happy Diwali!');
    expect(cleanGiftText('   ', 'A card message')).toBeNull();
    expect(() => cleanGiftText('Call me on +94 77 123 4567', 'A card message')).toThrow();
  });
});

describe('gift notices (ADR-033)', () => {
  it('tells the tutor who the gift is from and opens the card', () => {
    expect(
      render('billing.gift.received', {
        amountMinor: 2500,
        currency: 'USD',
        fromName: 'Noah H',
        giftFor: 'tutor',
        giftId: GIFT_ID,
      }),
    ).toMatchObject({
      leading: { iconKey: 'Star', tone: 'success' },
      headline: { primary: 'Noah H sent you a gift' },
      actionButton: {
        label: 'Open the card',
        href: `../gifts?tab=received&gift=${GIFT_ID}`,
      },
    });
  });

  it('quotes the start of the thank-you note to the family', () => {
    const note = `${'Thank you so much for the lovely card and gift. '.repeat(4)}See you on Tuesday!`;
    const rendered = render('billing.gift.thanked', {
      tutorName: 'Barbara Y',
      notePreview: note,
      giftFor: 'family',
      giftId: GIFT_ID,
    });
    expect(rendered.headline.primary).toBe('Barbara Y sent you a thank-you note');
    expect(rendered.summary.length).toBeLessThanOrEqual(145);
    expect(rendered.summary.endsWith('…”')).toBe(true);
    expect(rendered.actionButton.href).toBe(`../gifts?gift=${GIFT_ID}`);
  });
});
