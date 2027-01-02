import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  BillingSettingsService,
  type BillingSettingsSubmission,
  type ClassOfferingSubmission,
} from './billing-settings.service';
import { requireBillingStaff } from './require-billing-staff';
import { fakeBillingAuditWriter } from '../../../test/billing-audit';

jest.mock('./require-billing-staff');

const settings: BillingSettingsSubmission = {
  effectiveFrom: '2027-01-01',
  reason: ' New year ',
  currency: 'USD',
  billingTimezone: 'America/New_York',
  rateChangeNoticeDays: 30,
};
const offering: ClassOfferingSubmission = {
  effectiveFrom: '2027-01-01',
  reason: 'Life happens',
  durationMinutes: 60,
  baseMinutes: 60,
  lateCancellationBillable: true,
  lateCancelAllowancePerMonth: 1,
  lateCancelMakeUpDays: 14,
  lateCancelTutorShareBps: 5000,
  familyMoveNoticeHours: 12,
  defaultPaymentOption: 'lesson_credit',
  allowedFirstPurchases: ['first_lesson', 'rest_of_month'],
  defaultFirstPurchase: 'rest_of_month',
};

describe('BillingSettingsService', () => {
  const tx = {
    orgBillingSetting: { create: jest.fn(), findFirst: jest.fn() },
    tutoringClassOffering: { create: jest.fn() },
    auditEvent: fakeBillingAuditWriter(jest.fn()),
  };
  const transaction = jest.fn((run: (inner: typeof tx) => unknown) => run(tx));
  const service = new BillingSettingsService({
    $transaction: transaction,
  } as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(requireBillingStaff).mockResolvedValue('staff-a');
    tx.orgBillingSetting.create.mockResolvedValue({ id: 'setting-a' });
    tx.orgBillingSetting.findFirst.mockResolvedValue({ currency: 'USD' });
    tx.tutoringClassOffering.create.mockResolvedValue({ id: 'offering-a' });
  });

  it('publishes the rate-increase notice with an audit event (#369)', async () => {
    await expect(service.publishSettings('user-a', 'org-a', settings)).resolves.toEqual({
      id: 'setting-a',
    });
    expect(requireBillingStaff).toHaveBeenCalledWith(
      'user-a',
      'org-a',
      'billing.settings',
    );
    expect(tx.orgBillingSetting.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ orgId: 'org-a', rateChangeNoticeDays: 30 }),
    });
    expect(tx.auditEvent.recorded).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: 'staff-a',
        action: 'billing_settings_published',
        reason: 'New year',
        afterValues: expect.objectContaining({ rateChangeNoticeDays: 30 }),
      }),
    });
  });

  it('keeps the academy currency: it changes only under Settings → General (ADR-040)', async () => {
    await expect(
      service.publishSettings('user-a', 'org-a', { ...settings, currency: 'GBP' }),
    ).rejects.toThrow('Settings → General');
    expect(tx.orgBillingSetting.create).not.toHaveBeenCalled();
    // The first settings choose it.
    tx.orgBillingSetting.findFirst.mockResolvedValue(null);
    await expect(
      service.publishSettings('user-a', 'org-a', { ...settings, currency: 'GBP' }),
    ).resolves.toEqual({ id: 'setting-a' });
  });

  it.each([
    [{ billingTimezone: 'Mars/Olympus' }, 'Invalid billing timezone'],
    [{ effectiveFrom: 'soon' }, 'Invalid effective date'],
    [{ creditTopUpMinMinor: 5000, creditTopUpMaxMinor: 1000 }, 'largest top-up'],
    [{ autoReloadWeeklyCapMaxMinor: 10 }, 'weekly auto-reload maximum'],
  ])('refuses settings that cannot work: %j', async (change, message) => {
    await expect(
      service.publishSettings('user-a', 'org-a', { ...settings, ...change }),
    ).rejects.toThrow(message);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('publishes the late-cancel allowance and the move notice of an offering (#370)', async () => {
    await expect(service.publishOffering('user-a', 'org-a', offering)).resolves.toEqual({
      id: 'offering-a',
    });
    const allowance = {
      lateCancelAllowancePerMonth: 1,
      lateCancelMakeUpDays: 14,
      lateCancelTutorShareBps: 5000,
      familyMoveNoticeHours: 12,
      introductoryOffer: 'none',
    };
    expect(tx.tutoringClassOffering.create).toHaveBeenCalledWith({
      data: expect.objectContaining(allowance),
    });
    expect(tx.auditEvent.recorded).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'class_offering_published',
        afterValues: expect.objectContaining(allowance),
      }),
    });
  });

  it('offers a free first week on pay-after, where no purchase is needed (#368)', async () => {
    await service.publishOffering('user-a', 'org-a', {
      ...offering,
      introductoryOffer: 'first_week_free',
      defaultPaymentOption: 'pay_after',
      allowedFirstPurchases: ['first_lesson'],
      defaultFirstPurchase: 'first_lesson',
    });
    expect(tx.tutoringClassOffering.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        introductoryOffer: 'first_week_free',
      }),
    });
  });

  it.each([
    [
      {
        introductoryOffer: 'first_recurring_lesson_free' as const,
        allowedFirstPurchases: ['first_lesson' as const],
        defaultFirstPurchase: 'first_lesson' as const,
      },
      'needs a purchase option covering later lessons',
    ],
    [{ defaultFirstPurchase: 'this_and_next_month' as const }, 'must be one of'],
    [{ firstPurchaseLessonCount: 4 }, 'needs a lesson count, and only then'],
  ])('refuses an offering that contradicts itself: %j', async (change, message) => {
    await expect(
      service.publishOffering('user-a', 'org-a', { ...offering, ...change }),
    ).rejects.toThrow(message);
    expect(transaction).not.toHaveBeenCalled();
  });
});
