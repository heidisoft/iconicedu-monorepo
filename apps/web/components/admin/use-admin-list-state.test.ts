import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAdminListState } from './use-admin-list-state';

const defaults = { search: '', pageIndex: 1, status: 'all' };
const KEY = 'admin-list:users';
const setup = () => renderHook(() => useAdminListState('users', defaults));
const save = (value: unknown) =>
  window.sessionStorage.setItem(KEY, JSON.stringify(value));

beforeEach(() => {
  window.sessionStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('restores the saved controls, ready to load at once', () => {
  save({ search: 'ana', pageIndex: 3, status: 'active' });
  const { result } = setup();
  expect(result.current).toMatchObject({
    state: { search: 'ana', pageIndex: 3, status: 'active' },
    debouncedSearch: 'ana',
    ready: true,
    hasChanges: true,
  });
});

it('ignores saved values of the wrong kind and pages that cannot exist', () => {
  save({ search: 5, pageIndex: -2, status: 'active', extra: true });
  expect(setup().result.current.state).toEqual({ ...defaults, status: 'active' });
});

it.each(['{broken', 'null'])(
  'starts from the defaults when storage holds %s',
  (value) => {
    window.sessionStorage.setItem(KEY, value);
    expect(setup().result.current).toMatchObject({ state: defaults, ready: true });
  },
);

it('works when storage is unavailable', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  const { result } = setup();
  act(() => result.current.setFilter('status', 'active'));
  expect(result.current.state.status).toBe('active');
});

it('goes back to the first page on a new filter, but not on the same one', () => {
  const { result } = setup();
  act(() => result.current.setPageIndex((page) => page + 3));
  act(() => result.current.setFilter('status', 'all'));
  expect(result.current.state.pageIndex).toBe(4);
  act(() => result.current.setFilter('status', 'active'));
  expect(result.current.state).toEqual({ ...defaults, status: 'active' });
  expect(JSON.parse(window.sessionStorage.getItem(KEY)!)).toEqual(result.current.state);
});

it('waits for typing to pause before searching', () => {
  const { result } = setup();
  act(() => result.current.setFilter('search', 'an'));
  act(() => vi.advanceTimersByTime(300));
  act(() => result.current.setFilter('search', 'ana'));
  act(() => vi.advanceTimersByTime(300));
  expect(result.current).toMatchObject({ debouncedSearch: '', ready: false });
  act(() => vi.advanceTimersByTime(100));
  expect(result.current).toMatchObject({ debouncedSearch: 'ana', ready: true });
});

it('clears everything without waiting', () => {
  save({ search: 'ana', pageIndex: 3, status: 'active' });
  const { result } = setup();
  act(() => result.current.resetFilters());
  expect(result.current).toMatchObject({
    state: defaults,
    debouncedSearch: '',
    ready: true,
    hasChanges: false,
  });
});
