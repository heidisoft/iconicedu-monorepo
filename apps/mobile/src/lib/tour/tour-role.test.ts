import { resolveTourRole, tourIdFor } from './tour-role';

describe('resolveTourRole', () => {
  it.each(['guardian', 'child', 'educator', 'staff'])(
    'maps %s to its own tour',
    (kind) => {
      expect(resolveTourRole(kind)).toBe(kind);
    },
  );

  it('gives no tour while a parent views as their child', () => {
    expect(resolveTourRole('child', { isViewingAsChild: true })).toBeNull();
    expect(resolveTourRole('guardian', { isViewingAsChild: true })).toBeNull();
  });

  it('gives no tour to unknown or missing kinds', () => {
    expect(resolveTourRole('system')).toBeNull();
    expect(resolveTourRole(undefined)).toBeNull();
    expect(resolveTourRole(null)).toBeNull();
  });
});

it('builds tour ids from kind and role', () => {
  expect(tourIdFor('classroom', 'educator')).toBe('classroom.educator');
});
