import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LearningSpaceVM } from '@iconicedu/shared-types';
import { useRecentClassrooms } from './use-recent-classrooms';

const KEY = 'iconicedu:recent-classrooms:org:profile';
const space = (id: string) =>
  ({ channels: { primaryChannel: { ids: { id } } } }) as unknown as LearningSpaceVM;
const spaces = ['a', 'b', 'c'].map(space);
const setup = (props: Partial<Parameters<typeof useRecentClassrooms>[0]> = {}) =>
  renderHook(useRecentClassrooms, {
    initialProps: {
      enabled: true,
      orgId: 'org',
      profileId: 'profile',
      activeChannelId: null,
      learningSpaces: spaces,
      ...props,
    },
  });
const idsOf = (list: LearningSpaceVM[]) =>
  list.map((entry) => entry.channels.primaryChannel.ids.id);
const save = (value: unknown) => window.localStorage.setItem(KEY, JSON.stringify(value));
const saved = () => JSON.parse(window.localStorage.getItem(KEY) ?? 'null');

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it('puts the opened classroom first, without repeating it', () => {
  save(['a', 'b']);
  const { result } = setup({ activeChannelId: 'b' });
  expect(idsOf(result.current)).toEqual(['b', 'a']);
  expect(saved()).toEqual(['b', 'a']);
});

it('does not remember a conversation that is not a classroom', () => {
  save(['a']);
  const { result } = setup({ activeChannelId: 'direct-message' });
  expect(idsOf(result.current)).toEqual(['a']);
  expect(saved()).toEqual(['a']);
});

it('hides classrooms that are gone and keeps the list to 20', () => {
  save(Array.from({ length: 25 }, (_, index) => `old-${index}`));
  const { result } = setup({ activeChannelId: 'c' });
  expect(idsOf(result.current)).toEqual(['c']);
  expect(saved()).toHaveLength(20);
});

it.each(['{broken', '{"a":1}', '[1,null]'])(
  'starts empty when storage holds %s',
  (value) => {
    window.localStorage.setItem(KEY, value);
    expect(setup().result.current).toEqual([]);
  },
);

it('neither shows nor saves anything when off', () => {
  save(['a']);
  const { result } = setup({ enabled: false, activeChannelId: 'b' });
  expect(result.current).toEqual([]);
  expect(saved()).toEqual(['a']);
});

it('lasts until reload when storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(idsOf(setup({ activeChannelId: 'a' }).result.current)).toEqual(['a']);
});
