import { grantTopUpBonus, topUpBonusMinor, topUpBonusRuleOn } from './topup-bonus';
import { postLedgerOperation } from './credit-ledger.repository';

jest.mock('./credit-ledger.repository', () => ({
  postLedgerOperation: jest.fn().mockResolvedValue({ postingId: 'posting-1' }),
}));

const RULE = {
  id: 'bonus',
  offerType: 'topup_bonus',
  scope: 'organization',
  enabled: true,
  basisPoints: 500,
  minAmountMinor: 20_000,
  effectiveFrom: '2027-01-01',
  label: 'Top-up bonus',
};

describe('topUpBonusRuleOn', () => {
  it('uses the latest academy-wide rule and honours turning it off', () => {
    expect(topUpBonusRuleOn([RULE], '2027-01-10')?.id).toBe('bonus');
    expect(topUpBonusRuleOn([RULE], '2026-12-31')).toBeNull();
    expect(
      topUpBonusRuleOn(
        [RULE, { ...RULE, id: 'off', enabled: false, effectiveFrom: '2027-01-05' }],
        '2027-01-10',
      ),
    ).toBeNull();
    expect(
      topUpBonusRuleOn(
        [
          { ...RULE, offerType: 'family' },
          { ...RULE, minAmountMinor: null },
        ],
        '2027-01-10',
      ),
    ).toBeNull();
  });
});

describe('topUpBonusMinor', () => {
  it('pays nothing below the minimum and rounds half up above it', () => {
    expect(topUpBonusMinor(19_999, RULE)).toBe(0);
    expect(topUpBonusMinor(20_000, RULE)).toBe(1_000);
    expect(topUpBonusMinor(20_010, { ...RULE, basisPoints: 250 })).toBe(500); // 500.25
    expect(topUpBonusMinor(20_020, { ...RULE, basisPoints: 250 })).toBe(501); // 500.5
  });
});

describe('grantTopUpBonus', () => {
  function tx(used = false) {
    return {
      orgBillingSetting: {
        findFirst: jest.fn().mockResolvedValue({ billingTimezone: 'America/New_York' }),
      },
      tutoringAutomaticOffer: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...RULE,
            minAmountMinor: BigInt(20_000),
            effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
          },
        ]),
      },
      tutoringTopupBonus: {
        findUnique: jest.fn().mockResolvedValue(used ? { id: 'b' } : null),
        create: jest.fn().mockResolvedValue({}),
      },
    };
  }
  const input = {
    orgId: 'org-1',
    billingAccountId: 'account-1',
    paymentId: 'payment-1',
    creditMinor: 30_000,
    // 1 Feb 03:00 UTC is still 31 January in New York.
    now: new Date('2027-02-01T03:00:00.000Z'),
  };

  beforeEach(() => jest.mocked(postLedgerOperation).mockClear());

  it('grants promotional credit once per payment and records the month in the billing timezone', async () => {
    const db = tx();
    await expect(grantTopUpBonus(db as never, input)).resolves.toBe(1_500);
    expect(postLedgerOperation).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        operationKey: 'topup-bonus:payment-1',
        operation: { type: 'promotional_grant', amountMinor: 1_500 },
        actor: { kind: 'system', id: null },
      }),
    );
    expect(db.tutoringTopupBonus.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        month: new Date('2027-01-01T00:00:00.000Z'),
        bonusMinor: BigInt(1_500),
        postingId: 'posting-1',
      }),
    });
  });

  it('grants nothing when the month’s bonus is used, or the top-up is too small', async () => {
    await expect(grantTopUpBonus(tx(true) as never, input)).resolves.toBe(0);
    await expect(
      grantTopUpBonus(tx() as never, { ...input, creditMinor: 10_000 }),
    ).resolves.toBe(0);
    await expect(
      grantTopUpBonus(tx() as never, { ...input, creditMinor: 0 }),
    ).resolves.toBe(0);
    expect(postLedgerOperation).not.toHaveBeenCalled();
  });
});
