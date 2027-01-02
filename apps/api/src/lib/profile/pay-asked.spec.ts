import { createFakeSupabase } from '../../../test/fake-supabase';
import { readPayAsked } from './pay-asked';

const read = (tables: Record<string, Array<Record<string, unknown>>>) =>
  readPayAsked(
    createFakeSupabase({
      tutor_pay_requests: [],
      tutoring_pricing_settings: [],
      ...tables,
    }) as never,
    'org',
    'tutor',
  );

describe('readPayAsked (ADR-043 §2)', () => {
  it('is false until the tutor asks or staff set a rate', async () => {
    await expect(read({})).resolves.toBe(false);
    await expect(
      read({
        tutor_pay_requests: [{ id: 'r', org_id: 'org', tutor_profile_id: 'other' }],
        tutoring_pricing_settings: [
          { id: 'p', org_id: 'org', tutor_profile_id: 'tutor', kind: 'tutor_margin' },
        ],
      }),
    ).resolves.toBe(false);
  });

  it('is true once either exists', async () => {
    await expect(
      read({
        tutor_pay_requests: [{ id: 'r', org_id: 'org', tutor_profile_id: 'tutor' }],
      }),
    ).resolves.toBe(true);
    await expect(
      read({
        tutoring_pricing_settings: [
          { id: 'p', org_id: 'org', tutor_profile_id: 'tutor', kind: 'tutor_rate' },
        ],
      }),
    ).resolves.toBe(true);
  });
});
