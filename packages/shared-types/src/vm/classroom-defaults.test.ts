import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CLASSROOM_DEFAULTS,
  classroomDefaultsProblem,
  normalizeClassroomDefaults,
} from './classroom-defaults';

describe('normalizeClassroomDefaults', () => {
  it('falls back to the platform defaults for anything unknown', () => {
    expect(normalizeClassroomDefaults(null)).toEqual(DEFAULT_CLASSROOM_DEFAULTS);
    expect(
      normalizeClassroomDefaults({
        liveSessionsEnabled: 'yes',
        meetingProvider: 'custom',
        meetingMode: 'radio',
        themeKey: 'plaid',
        iconKey: 'unicorn',
      }),
    ).toEqual({ ...DEFAULT_CLASSROOM_DEFAULTS, liveSessionsEnabled: true });
  });

  it('keeps known values, in catalogue order without repeats', () => {
    expect(
      normalizeClassroomDefaults({
        liveSessionsEnabled: false,
        liveSessionProviders: ['custom', 'zoom', 'zoom', 'webex'],
        meetingProvider: 'zoom',
        meetingMode: 'audio',
        themeKey: 'violet',
        iconKey: 'chess-knight',
      }),
    ).toEqual({
      liveSessionsEnabled: false,
      liveSessionProviders: ['zoom', 'custom'],
      meetingProvider: 'zoom',
      meetingMode: 'audio',
      themeKey: 'violet',
      iconKey: 'chess-knight',
    });
  });

  it('only lets an on-demand provider be the default', () => {
    expect(normalizeClassroomDefaults({ meetingProvider: 'jitsi' }).meetingProvider).toBe(
      null,
    );
  });
});

describe('classroomDefaultsProblem', () => {
  it('needs a provider, and a default admins may pick', () => {
    expect(
      classroomDefaultsProblem({
        ...DEFAULT_CLASSROOM_DEFAULTS,
        liveSessionProviders: [],
      }),
    ).toMatch(/at least one/);
    expect(
      classroomDefaultsProblem({
        ...DEFAULT_CLASSROOM_DEFAULTS,
        liveSessionProviders: ['daily'],
        meetingProvider: 'zoom',
      }),
    ).toMatch(/must be one admins may pick/);
    expect(
      classroomDefaultsProblem({
        ...DEFAULT_CLASSROOM_DEFAULTS,
        meetingProvider: 'daily',
      }),
    ).toBeNull();
  });
});
