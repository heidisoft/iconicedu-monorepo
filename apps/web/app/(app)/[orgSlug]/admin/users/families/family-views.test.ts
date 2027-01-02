import { expect, it } from 'vitest';

import { familyPageHref, resolveFamilyView } from './family-views';

it('reads the view a family page was opened from, or the full list', () => {
  expect(resolveFamilyView('archived')).toBe('archived');
  expect(resolveFamilyView(['mine', 'all'])).toBe('mine');
  expect(resolveFamilyView(undefined)).toBe('all');
  expect(resolveFamilyView('toString')).toBe('all');
});

it('links to a family page, remembering the list', () => {
  expect(familyPageHref('i', 'f1', 'all')).toBe('/i/admin/users/families/f1');
  expect(familyPageHref('i', 'f1', 'needs-lead')).toBe(
    '/i/admin/users/families/f1?from=needs-lead',
  );
});
