import { describe, expect, it } from 'vitest';
import {
  hasAddOn,
  isOrgAddOnKey,
  ORG_ADD_ON_DETAILS,
  ORG_ADD_ON_KEYS,
} from './org-add-ons';

describe('org add-ons (ADR-040 §8)', () => {
  it('describes every add-on', () => {
    for (const key of ORG_ADD_ON_KEYS) {
      expect(ORG_ADD_ON_DETAILS[key].label).toBeTruthy();
      expect(ORG_ADD_ON_DETAILS[key].description).toBeTruthy();
    }
  });

  it('is off unless the API said it is on', () => {
    expect(hasAddOn({ addOns: ['tutor_gifts'] }, 'tutor_gifts')).toBe(true);
    expect(hasAddOn({ addOns: ['tutor_gifts'] }, 'assessments')).toBe(false);
    expect(hasAddOn({}, 'tutor_gifts')).toBe(false);
    expect(hasAddOn(null, 'tutor_gifts')).toBe(false);
  });

  it('recognises only known keys', () => {
    expect(isOrgAddOnKey('parent_referrals')).toBe(true);
    expect(isOrgAddOnKey('learning_spaces')).toBe(false);
    expect(isOrgAddOnKey(3)).toBe(false);
  });
});
