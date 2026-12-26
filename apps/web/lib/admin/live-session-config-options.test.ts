import { describe, expect, it } from 'vitest';

import {
  ADMIN_LIVE_SESSION_PROVIDER_OPTIONS,
  adminLiveSessionProviderOptions,
} from '@iconicedu/web/lib/admin/live-session-config-options';

describe('live-session-config-options', () => {
  it('only exposes daily, zoom, and custom provider options for admin forms', () => {
    expect(ADMIN_LIVE_SESSION_PROVIDER_OPTIONS).toEqual([
      { value: 'daily', label: 'Daily Meetings' },
      { value: 'zoom', label: 'Zoom (Video SDK)' },
      { value: 'custom', label: 'External' },
    ]);
  });
});

describe('adminLiveSessionProviderOptions', () => {
  it('offers every editor provider when the academy has no list', () => {
    expect(adminLiveSessionProviderOptions(null, 'daily')).toEqual(
      ADMIN_LIVE_SESSION_PROVIDER_OPTIONS,
    );
  });

  it('narrows to the allowed providers but keeps the classroom’s current one', () => {
    expect(
      adminLiveSessionProviderOptions(['zoom'], 'daily').map(({ value }) => value),
    ).toEqual(['daily', 'zoom']);
    expect(
      adminLiveSessionProviderOptions(['zoom'], 'jitsi').map(({ value }) => value),
    ).toEqual(['zoom', 'jitsi']);
  });
});
