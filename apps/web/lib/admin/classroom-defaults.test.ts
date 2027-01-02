import { describe, expect, it } from 'vitest';
import { DEFAULT_CLASSROOM_DEFAULTS } from '@iconicedu/shared-types';

import { newClassroomStartingValues } from '@iconicedu/web/lib/admin/classroom-defaults';

describe('newClassroomStartingValues', () => {
  it('starts a classroom with the academy’s provider, colour and icon', () => {
    expect(
      newClassroomStartingValues({
        ...DEFAULT_CLASSROOM_DEFAULTS,
        meetingProvider: 'zoom',
        meetingMode: 'audio',
        themeKey: 'violet',
        iconKey: 'calculator',
      }),
    ).toEqual({
      iconKey: 'calculator',
      themeKey: 'violet',
      liveSession: { enabled: true, provider: 'zoom', mode: 'audio', joinUrl: null },
    });
  });

  it('uses the first allowed provider before a default is chosen', () => {
    expect(
      newClassroomStartingValues({
        ...DEFAULT_CLASSROOM_DEFAULTS,
        liveSessionsEnabled: false,
        liveSessionProviders: ['custom'],
      }).liveSession,
    ).toEqual({ enabled: false, provider: 'custom', mode: 'video', joinUrl: null });
  });

  it('falls back to the platform defaults', () => {
    expect(newClassroomStartingValues(null)).toMatchObject({
      iconKey: 'sparkles',
      themeKey: 'teal',
      liveSession: { enabled: true, provider: 'daily' },
    });
  });
});
