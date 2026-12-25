import {
  calculateLessonPrice,
  resolveLessonPricing,
  type LessonPriceInput,
} from './lesson-price';

describe('resolveLessonPricing', () => {
  const organizationMargin = { kind: 'fixed', minorUnits: 500 } as const;
  const subjectMargin = { kind: 'percentage', basisPoints: 1500 } as const;
  const classroomMargin = { kind: 'fixed', minorUnits: 0 } as const;
  const defaults = { subjectTutorRateMinor: 4000, organizationMargin };

  it('falls back to the subject rate and organization margin', () => {
    expect(resolveLessonPricing(defaults)).toEqual({
      tutorRateMinor: 4000,
      margin: organizationMargin,
      tutorRateSource: 'subject',
      marginSource: 'organization',
    });
  });

  it('prefers the approved tutor rate and subject margin', () => {
    expect(
      resolveLessonPricing({ ...defaults, approvedTutorRateMinor: 4500, subjectMargin }),
    ).toEqual({
      tutorRateMinor: 4500,
      margin: subjectMargin,
      tutorRateSource: 'tutor',
      marginSource: 'subject',
    });
  });

  it('honors a zero classroom override while leaving the other component independent', () => {
    expect(
      resolveLessonPricing({
        ...defaults,
        approvedTutorRateMinor: 4500,
        classroomTutorRateMinor: 0,
        subjectMargin,
      }),
    ).toEqual({
      tutorRateMinor: 0,
      margin: subjectMargin,
      tutorRateSource: 'classroom',
      marginSource: 'subject',
    });
    expect(resolveLessonPricing({ ...defaults, subjectMargin, classroomMargin })).toEqual(
      {
        tutorRateMinor: 4000,
        margin: classroomMargin,
        tutorRateSource: 'subject',
        marginSource: 'classroom',
      },
    );
  });
});

const standardLesson: LessonPriceInput = {
  tutorRateMinor: 4000,
  baseMinutes: 60,
  lessonMinutes: 60,
  margin: { kind: 'fixed', minorUnits: 500 },
  discountMinor: 0,
};

describe('calculateLessonPrice', () => {
  it.each<[string, Partial<LessonPriceInput>, number, number, number]>([
    ['fixed margin', {}, 4000, 500, 4500],
    [
      'percentage margin',
      { margin: { kind: 'percentage', basisPoints: 1500 } },
      4000,
      600,
      4600,
    ],
    ['shorter scheduled duration', { lessonMinutes: 45 }, 3000, 500, 3500],
    ['discount larger than the margin', { discountMinor: 700 }, 4000, 500, 3800],
    ['fully discounted lesson', { discountMinor: 4500 }, 4000, 500, 0],
    [
      'rounds tutor pay before calculating percentage margin',
      {
        tutorRateMinor: 3,
        lessonMinutes: 30,
        margin: { kind: 'percentage', basisPoints: 2500 },
      },
      2,
      1,
      3,
    ],
  ])('%s', (_description, changes, tutorPayMinor, marginMinor, familySubtotalMinor) => {
    const input = { ...standardLesson, ...changes };
    expect(calculateLessonPrice(input)).toEqual({
      tutorPayMinor,
      marginMinor,
      familySubtotalMinor,
      discountMinor: input.discountMinor,
    });
  });

  // ADR-035: families see familiar prices; the margin takes the rounding.
  it('rounds a margin-priced lesson up to the step, in the academy currency too', () => {
    expect(
      calculateLessonPrice({
        ...standardLesson,
        tutorRateMinor: 3900,
        margin: { kind: 'percentage', basisPoints: 1000 },
        roundingStepMinor: 100,
      }),
    ).toMatchObject({ tutorPayMinor: 3900, marginMinor: 400, familySubtotalMinor: 4300 });
  });

  it('rounds a family price for a shorter lesson up to the step', () => {
    // $50 an hour for 50 minutes is $41.67, so $42; the tutor's pay is untouched.
    expect(
      calculateLessonPrice({
        ...standardLesson,
        lessonMinutes: 50,
        margin: { kind: 'family_price', hourlyMinor: 5000 },
        roundingStepMinor: 100,
      }),
    ).toMatchObject({ tutorPayMinor: 3333, marginMinor: 867, familySubtotalMinor: 4200 });
  });

  it('leaves a free lesson at zero', () => {
    expect(
      calculateLessonPrice({
        ...standardLesson,
        tutorRateMinor: 0,
        margin: { kind: 'fixed', minorUnits: 0 },
        roundingStepMinor: 100,
      }),
    ).toMatchObject({ familySubtotalMinor: 0 });
  });

  it.each<Partial<LessonPriceInput>>([
    { lessonMinutes: 0 },
    { baseMinutes: 0 },
    { lessonMinutes: 1.5 },
    { tutorRateMinor: -1 },
    { tutorRateMinor: Number.NaN },
    { tutorRateMinor: Number.MAX_SAFE_INTEGER, lessonMinutes: 120 },
    { discountMinor: -1 },
    { discountMinor: 4501 },
    { margin: { kind: 'fixed', minorUnits: -1 } },
    { margin: { kind: 'percentage', basisPoints: 1.5 } },
  ])('rejects invalid pricing input %o', (changes) => {
    expect(() => calculateLessonPrice({ ...standardLesson, ...changes })).toThrow(
      RangeError,
    );
  });
});
