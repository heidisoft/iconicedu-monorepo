// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserProfileVM } from '@iconicedu/shared-types';

const browser = vi.hoisted(() => ({ timezone: 'America/Toronto' as string | null }));
vi.mock('@iconicedu/utils', async (original) => ({
  ...(await original<typeof import('@iconicedu/utils')>()),
  getBrowserTimezone: () => browser.timezone,
}));

import { useDetectedTimezone } from './use-detected-timezone';

const profile = (kind: string, timezone: string | null) =>
  ({ kind, ids: { id: 'me' }, prefs: { timezone } }) as unknown as UserProfileVM;

describe('useDetectedTimezone', () => {
  beforeEach(() => {
    browser.timezone = 'America/Toronto';
  });

  it("saves the browser's time zone once for a parent without one", () => {
    const save = vi.fn().mockRejectedValue(new Error('offline'));
    const { rerender } = renderHook(({ value }) => useDetectedTimezone(value, save), {
      initialProps: { value: profile('guardian', 'UTC') },
    });
    rerender({ value: profile('guardian', null) });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith('me', 'America/Toronto');
  });

  it('keeps a saved time zone, and leaves other roles to choose', () => {
    const save = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useDetectedTimezone(profile('guardian', 'Asia/Colombo'), save));
    renderHook(() => useDetectedTimezone(profile('educator', 'UTC'), save));
    expect(save).not.toHaveBeenCalled();
  });

  it('saves nothing when the browser cannot tell', () => {
    browser.timezone = 'UTC';
    const save = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useDetectedTimezone(profile('guardian', 'UTC'), save));
    expect(save).not.toHaveBeenCalled();
  });
});
