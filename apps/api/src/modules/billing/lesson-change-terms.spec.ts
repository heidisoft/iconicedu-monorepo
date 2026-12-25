import { draftTotalsOf } from './draft-bill-refresh';
import { enrollmentTermsOn, standingCancellation } from './lesson-change-terms';

const t = (iso: string) => new Date(iso);

describe('standingCancellation', () => {
  const cancellation = {
    kind: 'cancellation',
    cancellation: 'tutor',
    scheduledStartAt: t('2027-01-10T15:00:00Z'),
    scheduledEndAt: t('2027-01-10T16:00:00Z'),
    createdAt: t('2027-01-09T10:00:00Z'),
  };
  it('bills a cancelled lesson from its recorded times', () => {
    expect(standingCancellation([cancellation])).toEqual({
      cancellation: 'tutor',
      startAt: cancellation.scheduledStartAt,
      endAt: cancellation.scheduledEndAt,
      covered: false,
    });
  });
  it('lets a later make-up replace the cancellation, so the lesson is charged once', () => {
    const makeup = {
      ...cancellation,
      kind: 'makeup',
      cancellation: null,
      createdAt: t('2027-01-09T11:00:00Z'),
    };
    expect(standingCancellation([cancellation, makeup])).toBeNull();
    expect(standingCancellation([])).toBeNull();
  });
});

describe('enrollmentTermsOn (TEST-005)', () => {
  const base = {
    tutorProfileId: 'tutor-a',
    subjectId: 'math',
    billingFamilyId: 'family-a',
    currency: 'USD',
  };
  const change = (
    kind: string,
    effectiveFrom: string,
    extra: Record<string, unknown> = {},
  ) => ({
    kind,
    effectiveFrom,
    tutorProfileId: null,
    subjectId: null,
    billingFamilyId: null,
    applyNewRate: false,
    createdAt: t(`${effectiveFrom}T00:00:00Z`),
    ...extra,
  });

  it('keeps earlier lessons with their tutor, family and rate', () => {
    const changes = [
      change('tutor', '2027-02-01', { tutorProfileId: 'tutor-b' }),
      change('billing_family', '2027-03-01', { billingFamilyId: 'family-b' }),
    ];
    expect(enrollmentTermsOn(base, changes, '2027-01-31')).toEqual({
      ...base,
      pricingTutorProfileId: 'tutor-a',
      pricingSubjectId: 'math',
      repricedAt: null,
    });
    expect(enrollmentTermsOn(base, changes, '2027-02-01')).toMatchObject({
      tutorProfileId: 'tutor-b',
      // The classroom keeps its rate unless staff apply the new tutor's (REQ-019).
      pricingTutorProfileId: 'tutor-a',
      billingFamilyId: 'family-a',
      repricedAt: null,
    });
    expect(enrollmentTermsOn(base, changes, '2027-03-15')).toMatchObject({
      tutorProfileId: 'tutor-b',
      billingFamilyId: 'family-b',
    });
  });

  it('prices from the new tutor when staff applied the new rate', () => {
    const changes = [
      change('tutor', '2027-02-01', { tutorProfileId: 'tutor-b', applyNewRate: true }),
    ];
    expect(enrollmentTermsOn(base, changes, '2027-02-08')).toMatchObject({
      pricingTutorProfileId: 'tutor-b',
      repricedAt: t('2027-02-01T00:00:00Z'),
    });
  });

  it('bills lessons from a currency change in the new currency, priced again (ADR-035)', () => {
    const changes = [
      change('tutor', '2027-02-01', { tutorProfileId: 'tutor-b' }),
      change('billing_currency', '2027-03-01', { currency: 'AUD' }),
    ];
    expect(enrollmentTermsOn(base, changes, '2027-02-28')).toMatchObject({
      currency: 'USD',
      pricingTutorProfileId: 'tutor-a',
      repricedAt: null,
    });
    // The booking quote is in USD, so the new tutor's rate prices AUD lessons.
    expect(enrollmentTermsOn(base, changes, '2027-03-01')).toMatchObject({
      currency: 'AUD',
      tutorProfileId: 'tutor-b',
      pricingTutorProfileId: 'tutor-b',
      pricingSubjectId: 'math',
      repricedAt: t('2027-03-01T00:00:00Z'),
    });
  });
});

describe('draftTotalsOf (TASK-015)', () => {
  it('recalculates a draft, turning it into a credit note or voiding it when empty', () => {
    expect(draftTotalsOf([4000, 4000])).toEqual({
      action: 'update',
      kind: 'lessons_bill',
      subtotalMinor: 8000,
      totalDueMinor: 8000,
    });
    expect(draftTotalsOf([-4000, 1000])).toEqual({
      action: 'update',
      kind: 'credit_note',
      subtotalMinor: -3000,
      totalDueMinor: 0,
    });
    expect(draftTotalsOf([])).toEqual({ action: 'void' });
  });
});
