import { describe, expect, it, vi } from 'vitest';
import {
  evaluatePosthogBooleanFlag,
  parseFeatureFlagValue,
  resolveFeatureFlagAppEnv,
} from './feature-flags';

const config = { apiKey: 'phc_test', host: 'https://flags.example.test/' };

function respond(body: unknown, ok = true) {
  return vi.fn().mockResolvedValue({ ok, json: async () => body } as Response);
}

describe('resolveFeatureFlagAppEnv', () => {
  it('uses the configured environment, else production builds count as production', () => {
    expect(resolveFeatureFlagAppEnv('Preview', 'production')).toBe('preview');
    expect(resolveFeatureFlagAppEnv('local', 'production')).toBe('local');
    expect(resolveFeatureFlagAppEnv(undefined, 'production')).toBe('production');
    expect(resolveFeatureFlagAppEnv('staging', 'development')).toBe('local');
    expect(resolveFeatureFlagAppEnv(null, undefined)).toBe('local');
  });
});

describe('parseFeatureFlagValue', () => {
  it('treats true, non-zero numbers and variant names as on', () => {
    expect(parseFeatureFlagValue(true)).toBe(true);
    expect(parseFeatureFlagValue(1)).toBe(true);
    expect(parseFeatureFlagValue('test-variant')).toBe(true);
    for (const off of [false, 0, '', 'false', '0', 'OFF', undefined, null, {}]) {
      expect(parseFeatureFlagValue(off)).toBe(false);
    }
  });
});

describe('evaluatePosthogBooleanFlag', () => {
  it('asks PostHog with the person and the app_env property', async () => {
    const fetch = respond({ featureFlags: { 'enable-message-pinning': true } });
    await expect(
      evaluatePosthogBooleanFlag({
        config,
        flagKey: 'enable-message-pinning',
        distinctId: 'profile-1',
        appEnv: 'local',
        personProperties: { org_id: 'org-1', app_env: 'production' },
        fetch,
      }),
    ).resolves.toBe(true);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://flags.example.test/decide/?v=3');
    expect(JSON.parse(init.body)).toEqual({
      api_key: 'phc_test',
      distinct_id: 'profile-1',
      // The process's own environment always wins over a caller's property.
      person_properties: { org_id: 'org-1', app_env: 'local' },
    });
  });

  it('fails closed', async () => {
    const base = {
      flagKey: 'enable-message-pinning',
      distinctId: 'p',
      appEnv: 'local' as const,
    };
    const on = { featureFlags: { 'enable-message-pinning': true } };
    expect(
      await evaluatePosthogBooleanFlag({
        ...base,
        config: { apiKey: '', host: config.host },
        fetch: respond(on),
      }),
    ).toBe(false);
    expect(
      await evaluatePosthogBooleanFlag({
        ...base,
        distinctId: ' ',
        config,
        fetch: respond(on),
      }),
    ).toBe(false);
    expect(
      await evaluatePosthogBooleanFlag({ ...base, config, fetch: respond(on, false) }),
    ).toBe(false);
    expect(
      await evaluatePosthogBooleanFlag({ ...base, config, fetch: respond({}) }),
    ).toBe(false);
    expect(
      await evaluatePosthogBooleanFlag({
        ...base,
        config,
        fetch: vi.fn().mockRejectedValue(new Error('timeout')),
      }),
    ).toBe(false);
  });
});
