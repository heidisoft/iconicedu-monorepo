import {
  apiFeatureFlagAppEnv,
  evaluateApiBooleanFlag,
} from '@iconicedu/api/lib/flags/feature-flags';

const ENV_KEYS = [
  'POSTHOG_KEY',
  'POSTHOG_HOST',
  'APP_ENV',
  'NEXT_PUBLIC_APP_ENV',
  'NODE_ENV',
  'SUPABASE_URL',
  'DATABASE_URL',
] as const;

describe('evaluateApiBooleanFlag (ADR-034)', () => {
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

  afterEach(() => {
    jest.restoreAllMocks();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  function decide(flags: Record<string, unknown>) {
    return jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ featureFlags: flags }),
    } as Response);
  }

  it('asks PostHog even on a local machine, and sends the environment', async () => {
    process.env.POSTHOG_KEY = 'phc_test';
    process.env.POSTHOG_HOST = 'https://flags.example.test';
    process.env.APP_ENV = 'local';
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_URL = 'postgresql://postgres@127.0.0.1:54322/postgres';
    const fetchSpy = decide({ 'enable-message-pinning': false });

    await expect(
      evaluateApiBooleanFlag({
        flagKey: 'enable-message-pinning',
        distinctId: 'profile-1',
      }),
    ).resolves.toBe(false);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://flags.example.test/decide/?v=3');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      api_key: 'phc_test',
      distinct_id: 'profile-1',
      person_properties: { app_env: 'local' },
    });
  });

  it('is off without a PostHog key, whatever the environment', async () => {
    delete process.env.POSTHOG_KEY;
    process.env.APP_ENV = 'local';
    const fetchSpy = decide({ 'enable-message-pinning': true });
    await expect(
      evaluateApiBooleanFlag({
        flagKey: 'enable-message-pinning',
        distinctId: 'profile-1',
      }),
    ).resolves.toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('turns a flag on only when PostHog does', async () => {
    process.env.POSTHOG_KEY = 'phc_test';
    decide({ 'enable-parent-referrals': true });
    await expect(
      evaluateApiBooleanFlag({
        flagKey: 'enable-parent-referrals',
        distinctId: 'anonymous',
      }),
    ).resolves.toBe(true);
  });

  it('reads the environment from APP_ENV, then NEXT_PUBLIC_APP_ENV, then NODE_ENV', () => {
    delete process.env.APP_ENV;
    process.env.NEXT_PUBLIC_APP_ENV = 'preview';
    process.env.NODE_ENV = 'production';
    expect(apiFeatureFlagAppEnv()).toBe('preview');
    delete process.env.NEXT_PUBLIC_APP_ENV;
    expect(apiFeatureFlagAppEnv()).toBe('production');
    process.env.APP_ENV = 'local';
    expect(apiFeatureFlagAppEnv()).toBe('local');
  });
});
