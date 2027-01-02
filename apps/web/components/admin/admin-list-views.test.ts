import { expect, it } from 'vitest';
import { editorHref, resolveListView } from './admin-list-views';
import { timezoneOptionsWith } from './option-lists';

const views = { all: {}, archived: {} };

it('accepts only a known view from the address', () => {
  expect(resolveListView(views, 'archived', 'all')).toBe('archived');
  for (const value of ['other', 'toString', '', undefined, ['archived']])
    expect(resolveListView(views, value, 'all')).toBe('all');
});

it('remembers the list an editor was opened from', () => {
  expect(editorHref('/admin/users/1', 'a&b')).toBe('/admin/users/1?from=a%26b');
});

it('always lists the saved timezone, once', () => {
  const listed = timezoneOptionsWith('America/New_York');
  expect(listed.filter(({ value }) => value === 'America/New_York')).toHaveLength(1);
  expect(timezoneOptionsWith('Old/Zone')[0]).toEqual({
    value: 'Old/Zone',
    label: 'Old/Zone',
  });
  expect(timezoneOptionsWith(null)).toHaveLength(timezoneOptionsWith().length);
});
