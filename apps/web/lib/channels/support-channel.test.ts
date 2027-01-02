import { expect, it } from 'vitest';
import type { ChannelVM } from '@iconicedu/shared-types';
import { findSupportChannelId } from './support-channel';

const channel = (id: string, purpose: string, status = 'active') =>
  ({
    ids: { id },
    basics: { kind: 'channel', purpose },
    lifecycle: { status },
  }) as unknown as ChannelVM;

it('finds the open support channel', () => {
  expect(
    findSupportChannelId([
      channel('news', 'announcements'),
      channel('old', 'support', 'archived'),
      channel('help', 'support'),
    ]),
  ).toBe('help');
});

it('is null when there is none', () => {
  expect(findSupportChannelId([channel('news', 'announcements')])).toBeNull();
});
