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
    meetingProvider: 'daily',
    ...extra,
  }) as Facts['offerings'][number];

const ready: Facts = {
  currency: 'USD',
  settings: [{ ...row, billingTimezone: 'UTC' } as Facts['settings'][number]],
  offerings: [offering(null)],
  pricingDefaults: [price('organization_margin', null), price('subject_rate', 'maths')],
};
const maths = { id: 'maths', hasBookableTutor: true };

describe('subjectSetupGaps', () => {
  it('finds nothing missing once a family could book', () => {
    expect(subjectSetupGaps(ready, maths)).toEqual([]);
  });

  it('lists everything a new organization still needs, in the order to fix it', () => {
    expect(
      subjectSetupGaps(
        { currency: null, settings: [], offerings: [], pricingDefaults: [] },
        { id: 'maths', hasBookableTutor: false },
      ),
    ).toEqual([
      'billing_rules',
      'academy_margin',
      'default_rate',
      'class_offering',
      'tutor',
    ]);
  });

  it('needs the academy margin even when the subject has its own', () => {
    const pricingDefaults = [
      price('subject_margin', 'maths'),
      price('subject_rate', 'maths'),
    ];
    expect(subjectSetupGaps({ ...ready, pricingDefaults }, maths)).toEqual([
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

  it("uses the subject's own offering before the all-subjects one", () => {
    const offerings = [offering(null), offering('maths', { meetingProvider: null })];
    expect(subjectSetupGaps({ ...ready, offerings }, maths)).toEqual(['class_offering']);
    expect(subjectSetupGaps({ ...ready, offerings }, { ...maths, id: 'art' })).toEqual([
      'default_rate',
    ]);
  });
});
