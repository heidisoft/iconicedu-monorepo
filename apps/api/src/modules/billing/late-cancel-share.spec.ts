import { readEnrollmentChanges } from './lesson-change-terms';
import { priceEnrolledLesson } from './lesson-charge.reader';
import { readLessonTutorPay } from './late-cancel-share';

jest.mock('./lesson-change-terms', () => ({
  ...jest.requireActual('./lesson-change-terms'),
  readEnrollmentChanges: jest.fn(),
}));
jest.mock('./lesson-charge.reader', () => ({ priceEnrolledLesson: jest.fn() }));
const price = jest.mocked(priceEnrolledLesson);

const booking = {
  classroomId: 'space-1',
  tutorProfileId: 'tutor-1',
  subjectId: 'maths',
  billingFamilyId: 'family-1',
  currency: 'USD',
  pricedAt: new Date('2037-11-01T00:00:00Z'),
  baseMinutes: null,
  quote: {},
};
const read = (rows: unknown[] = [booking]) =>
  readLessonTutorPay(
    {
      $queryRaw: jest.fn().mockResolvedValue(rows),
      tutoringPricingSetting: {},
      tutorPayCurrency: { findFirst: jest.fn().mockResolvedValue(null) },
      // No billing settings: no family currency (ADR-035).
      orgBillingSetting: { findFirst: jest.fn().mockResolvedValue(null) },
      familyCurrencySetting: { findMany: jest.fn().mockResolvedValue([]) },
    } as never,
    {
      orgId: 'org',
      enrollmentId: 'enrollment-1',
      lesson: {
        occurrenceKey: new Date('2037-12-02T14:00:00Z'),
        startAt: new Date('2037-12-03T14:00:00Z'),
        endAt: new Date('2037-12-03T15:30:00Z'),
      },
      billingDate: '2037-12-03',
      now: new Date('2037-12-01T00:00:00Z'),
    },
  );

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(readEnrollmentChanges).mockResolvedValue(new Map());
});

it('is the tutor’s pay for the lesson at its booked price and length', async () => {
  price.mockResolvedValue({ snapshot: { tutorPayMinor: 3000 } } as never);
  await expect(read()).resolves.toEqual({
    tutorProfileId: 'tutor-1',
    currency: 'USD',
    tutorPayMinor: 3000,
  });
  expect(price).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      pricedAt: booking.pricedAt,
      scheduledMinutes: 90,
      startAt: new Date('2037-12-02T14:00:00Z'),
    }),
  );
});

it('is zero when the lesson has no price, so the family can still cancel', async () => {
  price.mockRejectedValue(new RangeError('No price'));
  await expect(read()).resolves.toMatchObject({ tutorPayMinor: 0 });
});

it('does not hide any other failure as zero pay', async () => {
  price.mockRejectedValue(new Error('offline'));
  await expect(read()).rejects.toThrow('offline');
});

it('fails for an unknown booking', async () => {
  await expect(read([])).rejects.toThrow('Classroom booking not found');
});

it('also gives the pay in the tutor’s own currency when they are paid in another one (ADR-026)', async () => {
  price.mockResolvedValue({
    snapshot: {
      tutorPayMinor: 625,
      tutorPayLocalMinor: 200_000,
      payFx: {
        payCurrency: 'LKR',
        billingCurrency: 'USD',
        rate: '320',
        rateId: 'rate-1',
      },
    },
  } as never);
  await expect(read()).resolves.toEqual({
    tutorProfileId: 'tutor-1',
    currency: 'USD',
    tutorPayMinor: 625,
    local: { payCurrency: 'LKR', tutorPayMinor: 200_000 },
  });
});
