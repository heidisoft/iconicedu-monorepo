import type { BillingSettingsOverviewVM } from '@iconicedu/shared-types';
import { subjectSetupGaps } from './subject-setup';

type Facts = Parameters<typeof subjectSetupGaps>[0];
const row = { id: 'row', effectiveFrom: '2026-01-01', current: true };
const price = (
  kind: BillingSettingsOverviewVM['pricingDefaults'][number]['kind'],
  subjectId: string | null,
  extra = {},
) => ({
  ...row,
  kind,
  subjectId,
  currency: 'USD',
  amount: 4000,
  marginUnit: null,
  ...extra,
});
const offering = (subjectId: string | null, extra = {}) =>
  ({
    ...row,
    subjectId,
    ...extra,
  }) as Facts['offerings'][number];

const ready: Facts = {
  currency: 'USD',
  settings: [{ ...row, billingTimezone: 'UTC' } as Facts['settings'][number]],
  offerings: [offering(null)],
  pricingDefaults: [price('organization_margin', null), price('subject_rate', 'maths')],
  hasDefaultMeetingProvider: true,
};
const maths = { id: 'maths', hasBookableTutor: true };

describe('subjectSetupGaps', () => {
  it('finds nothing missing once a family could book', () => {
    expect(subjectSetupGaps(ready, maths)).toEqual([]);
  });

  it('lists everything a new organization still needs, in the order to fix it', () => {
    expect(
      subjectSetupGaps(
        {
          currency: null,
          settings: [],
          offerings: [],
          pricingDefaults: [],
          hasDefaultMeetingProvider: false,
        },
        { id: 'maths', hasBookableTutor: false },
      ),
    ).toEqual([
      'billing_rules',
      'academy_margin',
      'default_rate',
      'class_offering',
      'meeting_provider',
      'tutor',
    ]);
  });

  it('needs something that sets the margin: a margin or a family price (ADR-026)', () => {
    const rate = price('subject_rate', 'maths');
    const gaps = (...rows: ReturnType<typeof price>[]) =>
      subjectSetupGaps({ ...ready, pricingDefaults: [rate, ...rows] }, maths);
    expect(gaps()).toEqual(['academy_margin']);
    expect(gaps(price('subject_margin', 'maths'))).toEqual([]);
    expect(gaps(price('subject_family_price', 'maths'))).toEqual([]);
    expect(gaps(price('organization_family_price', null))).toEqual([]);
    // Another subject's price, or a family price that has ended, sets nothing here.
    expect(gaps(price('subject_family_price', 'science'))).toEqual(['academy_margin']);
    expect(gaps(price('organization_family_price', null, { amount: 0 }))).toEqual([
      'academy_margin',
    ]);
  });

  it('ignores scheduled rates, other subjects and other currencies', () => {
    const margin = price('organization_margin', null);
    for (const rate of [
      price('subject_rate', 'maths', { current: false }),
      price('subject_rate', 'science'),
      price('subject_rate', 'maths', { currency: 'AUD' }),
    ])
      expect(
        subjectSetupGaps({ ...ready, pricingDefaults: [margin, rate] }, maths),
      ).toEqual(['default_rate']);
  });

  it('needs an offering for the subject, its own or the all-subjects one', () => {
    const offerings = [offering('art')];
    expect(subjectSetupGaps({ ...ready, offerings }, maths)).toEqual(['class_offering']);
    expect(subjectSetupGaps({ ...ready, offerings: [offering('maths')] }, maths)).toEqual(
      [],
    );
    expect(
      subjectSetupGaps(
        { ...ready, offerings: [offering('art', { current: false })] },
        {
          ...maths,
          id: 'art',
        },
      ),
    ).toEqual(['default_rate', 'class_offering']);
  });

  it('needs a default meeting provider under Settings → Classrooms', () => {
    expect(
      subjectSetupGaps({ ...ready, hasDefaultMeetingProvider: false }, maths),
    ).toEqual(['meeting_provider']);
  });
});
