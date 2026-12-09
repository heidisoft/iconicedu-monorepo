import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { StripeTaxRateService } from './stripe-tax-rate.service';

jest.mock('./require-billing-staff', () => ({
  requireBillingStaff: jest.fn().mockResolvedValue('staff-1'),
}));
jest.mock('@iconicedu/api/lib/flags/posthog-openfeature', () => ({
  evaluateApiBooleanFlag: jest.fn().mockResolvedValue(true),
}));
const { evaluateApiBooleanFlag } = jest.requireMock(
  '@iconicedu/api/lib/flags/posthog-openfeature',
) as { evaluateApiBooleanFlag: jest.Mock };

const HEAD_OFFICE = {
  country: 'AU',
  line1: '1 Example St',
  line2: null,
  city: 'Sydney',
  state: 'NSW',
  postalCode: '2000',
};

function setup(inEffect: Record<string, unknown> | null = null) {
  const tx = {
    tutoringPricingSetting: {
      findFirst: jest.fn().mockResolvedValue(inEffect),
      create: jest.fn().mockResolvedValue({ id: 'setting-1' }),
    },
    billingAuditEvent: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
  } as unknown as PrismaService;
  const gateway = {
    readTaxSettings: jest
      .fn()
      .mockResolvedValue({ status: 'active', headOffice: HEAD_OFFICE }),
    calculateReferenceTax: jest.fn().mockResolvedValue({
      calculationId: 'taxcalc_1',
      amountMinor: 10_000_000,
      inclusive: true,
      taxMinor: 909_091,
      taxNames: ['GST'],
    }),
  };
  const payments = {
    requireStripeCheckoutAccount: jest.fn().mockResolvedValue('acct_1'),
  } as unknown as PaymentProvidersService;
  const service = new StripeTaxRateService(prisma, payments, {
    gateway,
  } as unknown as StripePaymentProvider);
  return { service, tx, gateway };
}

const input = {
  currency: 'AUD',
  effectiveFrom: '2027-01-01',
  inclusive: true,
  reason: 'Use Stripe Tax',
};

describe('StripeTaxRateService.sync (ADR-009)', () => {
  beforeEach(() => evaluateApiBooleanFlag.mockResolvedValue(true));

  it('publishes the rate Stripe calculates at the head office as a Stripe tax rate', async () => {
    const { service, tx, gateway } = setup({
      amount: 0,
      taxInclusive: false,
      label: 'Tax',
      taxSource: null,
    });

    const result = await service.sync('user-1', 'org-1', input);

    expect(gateway.calculateReferenceTax).toHaveBeenCalledWith({
      accountId: 'acct_1',
      currency: 'AUD',
      inclusive: true,
      address: HEAD_OFFICE,
    });
    expect(tx.tutoringPricingSetting.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'tax_rate',
        amount: 1_000,
        taxInclusive: true,
        label: 'GST',
        taxSource: 'stripe',
        stripeTaxCalculationId: 'taxcalc_1',
      }),
      select: { id: true },
    });
    expect(tx.billingAuditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'tax_rate_synced_from_stripe',
        beforeValues: {
          basisPoints: 0,
          inclusive: false,
          label: 'Tax',
          source: 'manual',
        },
      }),
    });
    expect(result).toEqual(
      expect.objectContaining({ published: true, basisPoints: 1_000, label: 'GST' }),
    );
  });

  it('publishes nothing when the Stripe rate in effect already matches', async () => {
    const { service, tx } = setup({
      amount: 1_000,
      taxInclusive: true,
      label: 'GST',
      taxSource: 'stripe',
    });

    const result = await service.sync('user-1', 'org-1', input);

    expect(result.published).toBe(false);
    expect(tx.tutoringPricingSetting.create).not.toHaveBeenCalled();
    expect(tx.billingAuditEvent.create).not.toHaveBeenCalled();
  });

  it('asks staff to finish Stripe Tax setup before calculating', async () => {
    const { service, gateway } = setup();
    gateway.readTaxSettings.mockResolvedValue({ status: 'pending', headOffice: null });

    await expect(service.sync('user-1', 'org-1', input)).rejects.toThrow(
      ConflictException,
    );
    expect(gateway.calculateReferenceTax).not.toHaveBeenCalled();
  });

  it('is hidden while the flag is off', async () => {
    evaluateApiBooleanFlag.mockResolvedValue(false);
    const { service, gateway } = setup();

    await expect(service.sync('user-1', 'org-1', input)).rejects.toThrow(
      NotFoundException,
    );
    expect(gateway.readTaxSettings).not.toHaveBeenCalled();
  });
});
