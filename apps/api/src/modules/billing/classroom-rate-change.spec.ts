import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { enqueueBillingNotice } from './billing-notice-event';
import { familyPricingForBooked } from './family-currency';
import {
  assertRateChangeCanMove,
  movedStart,
  noticeEffectiveFrom,
  notifyClassroomRateChange,
  readClassroomRateChange,
  type ClassroomRateCandidate,
} from './classroom-rate-change';

jest.mock('./billing-notice-event');
jest.mock('./family-currency', () => ({
  familyPricingForBooked: jest.fn(async (_db: unknown, input: { currency: string }) => ({
    currency: input.currency,
  })),
}));

const NOW = new Date('2026-12-13T15:00:00.000Z');
const row = (
  id: string,
  kind: string,
  amount: number,
  effectiveFrom = '2026-12-01',
  marginUnit: string | null = null,
) => ({
  id,
  kind,
  amount,
  marginUnit,
  currency: 'USD',
  effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`),
  approvedAt: null,
  subjectId: null,
  classroomId: null,
  billingFamilyId: null,
  label: null,
  taxInclusive: null,
});

describe('noticeEffectiveFrom', () => {
  const at = (
    requestedFrom: string,
    increases: boolean,
    noticeDays = 30,
    today = '2026-12-13',
  ) => noticeEffectiveFrom({ requestedFrom, today, noticeDays, increases });

  it('holds an increase until the notice date', () => {
    expect(at('2026-12-20', true)).toBe('2027-01-12');
    expect(at('2027-01-11', true)).toBe('2027-01-12');
  });

  it('keeps a date that already gives enough notice, and every decrease', () => {
    expect(at('2027-01-12', true)).toBe('2027-01-12');
    expect(at('2027-03-01', true)).toBe('2027-03-01');
    expect(at('2026-12-20', false)).toBe('2026-12-20');
  });

  it('changes nothing while the notice is off, even for a past date', () => {
    expect(at('2026-12-01', true, 0)).toBe('2026-12-01');
  });
});

describe('readClassroomRateChange', () => {
  const queryRaw = jest.fn();
  const findMany = jest.fn();
  const findSettings = jest.fn();
  const db = {
    $queryRaw: queryRaw,
    tutoringPricingSetting: { findMany },
    // Every tutor here is paid in the billing currency (ADR-026).
    tutorPayCurrency: { findFirst: jest.fn().mockResolvedValue(null) },
    // ADR-035: the month's locked rate for a family billed in AUD.
    tutorPayFxRate: {
      findFirst: jest.fn().mockResolvedValue({ id: 'fx-1', rate: '0.65' }),
    },
    orgBillingSetting: { findFirst: findSettings },
  } as unknown as Prisma.TransactionClient;
  const enrollment = {
    id: 'enrollment',
    classroomTitle: 'Algebra',
    tutorProfileId: 'tutor',
    subjectId: 'subject',
    billingFamilyId: 'family',
    billingStartDate: '2026-12-01',
    pricedAt: new Date('2026-12-01T00:00:00.000Z'),
    currency: 'USD',
    billingCurrency: 'USD',
    policySnapshot: { billingTimezone: 'America/New_York', baseMinutes: 60 },
    quote: { pricing: [{ startAt: '2027-01-05T17:00:00.000Z' }] },
    scheduleIds: ['schedule'],
    lessonMinutes: 60,
  };
  const candidate: ClassroomRateCandidate = {
    id: 'pending',
    orgId: 'org',
    kind: 'tutor_classroom_rate',
    classroomId: 'class',
    tutorProfileId: 'tutor',
    currency: 'USD',
    amount: 5000,
    effectiveFrom: '2026-12-20',
  };
  const read = (change: Partial<ClassroomRateCandidate> = {}) =>
    readClassroomRateChange(db, { ...candidate, ...change }, NOW);
  let between: Array<{ effectiveFrom: Date }>;

  beforeEach(() => {
    jest.clearAllMocks();
    between = [];
    queryRaw.mockReset().mockResolvedValueOnce([enrollment]).mockResolvedValue([]);
    findSettings.mockResolvedValue({ rateChangeNoticeDays: 30 });
    jest
      .mocked(familyPricingForBooked)
      .mockImplementation(async (_db, input) => ({ currency: input.currency }));
    // The blocking lookup is the only read that asks for one row.
    findMany.mockImplementation(async (args: { take?: number }) =>
      args.take === 1
        ? between
        : [
            row('subject-rate', 'subject_rate', 4000),
            row('margin', 'organization_margin', 500, '2026-12-01', 'fixed'),
          ],
    );
  });

  it('moves an increase to the notice date with the prices before and after', async () => {
    await expect(read()).resolves.toMatchObject({
      familyId: 'family',
      classroomTitle: 'Algebra',
      currency: 'USD',
      requestedFrom: '2026-12-20',
      effectiveFrom: '2027-01-12',
      before: { familyMinor: 4500, tutorPayMinor: 4000, marginMinor: 500 },
      after: { familyMinor: 5500, tutorPayMinor: 5000, marginMinor: 500 },
      blockedBy: null,
    });
  });

  it('prices a family-currency enrollment with the academy rules, as its charges are (ADR-035)', async () => {
    const fx = {
      payCurrency: 'USD',
      billingCurrency: 'AUD',
      rate: '0.65',
      rateId: 'fx-1',
    };
    jest.mocked(familyPricingForBooked).mockImplementation(async () => ({
      currency: 'AUD',
      academy: { currency: 'USD', fx: new Map([['2026-12-20', fx]]) },
      roundingStepMinor: 50,
    }));
    queryRaw
      .mockReset()
      .mockResolvedValueOnce([{ ...enrollment, currency: 'AUD', billingCurrency: 'AUD' }])
      .mockResolvedValue([]);
    await read({ currency: 'AUD' });
    expect(familyPricingForBooked).toHaveBeenCalledWith(db, {
      orgId: 'org',
      currency: 'AUD',
      lessonDates: ['2026-12-20'],
      now: NOW,
    });
    const reads = findMany.mock.calls.map(([args]) => args.where?.currency);
    expect(reads).toContainEqual({ in: ['AUD', 'USD'] });
  });

  it('moves a higher staff margin too', async () => {
    await expect(
      read({
        id: undefined,
        kind: 'classroom_margin',
        tutorProfileId: undefined,
        amount: 800,
        marginUnit: 'fixed',
      }),
    ).resolves.toMatchObject({
      effectiveFrom: '2027-01-12',
      after: { familyMinor: 4800, tutorPayMinor: 4000, marginMinor: 800 },
    });
  });

  it('applies a decrease from its own date', async () => {
    const change = await read({ amount: 3500 });
    expect(change).toMatchObject({
      effectiveFrom: '2026-12-20',
      after: { familyMinor: 4000 },
    });
    expect(movedStart(change)).toEqual({});
  });

  it('keeps the date when the organization gives no notice', async () => {
    findSettings.mockResolvedValue({ rateChangeNoticeDays: 0 });
    await expect(read()).resolves.toMatchObject({
      effectiveFrom: '2026-12-20',
      noticeDays: 0,
    });
  });

  it('counts the notice from today in the billing timezone', async () => {
    const lateEvening = new Date('2026-12-14T03:00:00.000Z');
    await expect(
      readClassroomRateChange(db, candidate, lateEvening),
    ).resolves.toMatchObject({ effectiveFrom: '2027-01-12' });
  });

  it('finds nothing to announce without an enrolled family or a price change', async () => {
    await expect(read({ amount: 4000 })).resolves.toBeNull();
    queryRaw.mockReset().mockResolvedValueOnce([enrollment]).mockResolvedValue([]);
    await expect(read({ tutorProfileId: 'former-tutor' })).resolves.toBeNull();
    queryRaw.mockReset().mockResolvedValue([]);
    await expect(read()).resolves.toBeNull();
  });

  it('refuses to move past another classroom rate', async () => {
    between = [{ effectiveFrom: new Date('2027-01-01T00:00:00.000Z') }];
    const change = await read();
    expect(change?.blockedBy).toBe('2027-01-01');
    expect(() => assertRateChangeCanMove(change)).toThrow(ConflictException);
    expect(() => assertRateChangeCanMove(null)).not.toThrow();
  });

  it('announces one notice per pricing row, and none while the notice is off', async () => {
    const tx = {} as Prisma.TransactionClient;
    const change = await read();
    await notifyClassroomRateChange(tx, 'org', 'setting', 'class', 'USD', change);
    expect(enqueueBillingNotice).toHaveBeenCalledTimes(1);
    expect(enqueueBillingNotice).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        verb: 'billing.classroom.price_changed',
        dedupeKey: 'billing_notice:rate_change:setting',
        previousAmountMinor: 4500,
        amountMinor: 5500,
        effectiveFrom: '2027-01-12',
      }),
    );
    await notifyClassroomRateChange(tx, 'org', 'setting', 'class', 'USD', {
      ...change!,
      noticeDays: 0,
    });
    await notifyClassroomRateChange(tx, 'org', 'setting', 'class', 'USD', null);
    expect(enqueueBillingNotice).toHaveBeenCalledTimes(1);
  });
});
