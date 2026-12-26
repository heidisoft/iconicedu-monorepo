import {
  classroomLiveSessionConfig,
  provisioningRetryDelayMs,
} from './classroom-provisioning-policy';

describe('provisioningRetryDelayMs', () => {
  it('doubles from one minute and caps at an hour', () => {
    expect(
      [1, 2, 3, 4, 7, 8, 30].map((n) => provisioningRetryDelayMs(n) / 60_000),
    ).toEqual([1, 2, 4, 8, 60, 60, 60]);
  });
});

describe('classroomLiveSessionConfig', () => {
  it('uses the offering’s hosted provider and mode', () => {
    expect(
      classroomLiveSessionConfig({ meetingProvider: 'daily', meetingMode: 'audio' }),
    ).toEqual({
      enabled: true,
      provider: 'daily',
      mode: 'audio',
      joinUrl: null,
    });
  });

  it('refuses a provider that needs a per-class link, or none', () => {
    expect(() => classroomLiveSessionConfig({ meetingProvider: 'custom' })).toThrow(
      'no supported meeting provider',
    );
    expect(() => classroomLiveSessionConfig({})).toThrow('no supported meeting provider');
  });
});
