import type { OfferRuleRow } from './automatic-offers';
import { endingOffers, type FamilyClass } from './offer-endings';

function rule(overrides: Partial<OfferRuleRow>): OfferRuleRow {
  return {
    id: overrides.offerType ?? 'weekly_plan',
    offerType: 'weekly_plan',
    scope: 'organization',
    subjectId: null,
    tutorProfileId: null,
    classroomId: null,
    enabled: true,
    minCount: 2,
    basisPoints: 1000,
    label: 'Weekly plan saving',
    effectiveFrom: '2027-01-01',
    ...overrides,
  };
}

function lesson(enrollmentId: string, overrides: Partial<FamilyClass> = {}): FamilyClass {
  return {
    enrollmentId,
    learnerProfileId: 'ada',
    billingFamilyId: 'family-1',
    subjectId: 'maths',
    tutorProfileId: 'tutor-ann',
    classroomId: `room-${enrollmentId}`,
    classroomTitle: `Class ${enrollmentId}`,
    billingStartDate: '2027-01-04',
    withdrawnFrom: null,
    ...overrides,
  };
}

const base = {
  combinations: [],
  leavingEnrollmentId: 'b',
  effectiveFrom: '2027-03-01',
  graceDays: 30,
};

describe('endingOffers', () => {
  it('tells the class that loses a weekly-plan saving when the notice period runs out', () => {
    expect(
      endingOffers({ ...base, rows: [rule({})], classes: [lesson('a'), lesson('b')] }),
    ).toEqual([
      {
        enrollmentId: 'a',
        billingFamilyId: 'family-1',
        classroomTitle: 'Class a',
        offerType: 'weekly_plan',
        label: 'Weekly plan saving',
        endsOn: '2027-03-31',
      },
    ]);
  });

  it('ends the family saving for a brother or sister when the other child leaves', () => {
    const family = rule({ offerType: 'family', label: 'Family discount' });
    const ending = endingOffers({
      ...base,
      rows: [family],
      classes: [lesson('a'), lesson('b', { learnerProfileId: 'ben' })],
    });
    expect(ending.map((row) => [row.enrollmentId, row.offerType])).toEqual([
      ['a', 'family'],
    ]);
  });

  it('says nothing when the family still qualifies, or the other class ends first', () => {
    expect(
      endingOffers({
        ...base,
        rows: [rule({})],
        classes: [lesson('a'), lesson('b'), lesson('c')],
      }),
    ).toEqual([]);
    expect(
      endingOffers({
        ...base,
        rows: [rule({})],
        classes: [lesson('a', { withdrawnFrom: '2027-03-15' }), lesson('b')],
      }),
    ).toEqual([]);
  });

  it('says nothing when the saving is off for the other class', () => {
    expect(
      endingOffers({
        ...base,
        rows: [
          rule({}),
          rule({ id: 'off', scope: 'classroom', classroomId: 'room-a', enabled: false }),
        ],
        classes: [lesson('a'), lesson('b')],
      }),
    ).toEqual([]);
  });
});
