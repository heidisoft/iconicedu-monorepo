import { platformFeatureFlagKeys } from '@iconicedu/shared-types';
import {
  mobileFeatureFlagAppEnv,
  mobileFeatureFlagKeys,
  parseBooleanFeatureFlag,
} from './feature-flags';

describe('mobile feature flags (ADR-034)', () => {
  it('uses the one shared catalogue', () => {
    expect(mobileFeatureFlagKeys).toBe(platformFeatureFlagKeys);
  });

  it('normalizes PostHog boolean-style values', () => {
    expect(parseBooleanFeatureFlag(true)).toBe(true);
    expect(parseBooleanFeatureFlag('variant')).toBe(true);
    expect(parseBooleanFeatureFlag(1)).toBe(true);
    for (const off of [false, 'false', '0', 'off', '', 0, undefined, null]) {
      expect(parseBooleanFeatureFlag(off)).toBe(false);
    }
  });

  it('sends the build’s environment, so PostHog can target it', () => {
    expect(mobileFeatureFlagAppEnv('preview', false)).toBe('preview');
    expect(mobileFeatureFlagAppEnv('development', true)).toBe('development');
    expect(mobileFeatureFlagAppEnv(undefined, false)).toBe('production');
    expect(mobileFeatureFlagAppEnv(undefined, true)).toBe('local');
  });
});
