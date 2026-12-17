import { buildSteps } from './setup-steps';

it('takes a parent from name and phone straight to their child', () => {
  expect(buildSteps('guardian', null, true, true)).toEqual([
    'name',
    'phone',
    'first-child',
  ]);
  expect(buildSteps(null, 'guardian', false, true)).toEqual([
    'name',
    'phone',
    'first-child',
    'notifications',
  ]);
});

it('asks a parent for a time zone only when the phone could not tell it', () => {
  expect(buildSteps('guardian', null, true, false)).toContain('location');
});

it('still asks tutors and students where they are', () => {
  expect(buildSteps('educator', null, true, true)).toContain('location');
  expect(buildSteps('child', null, true, true)).toContain('location');
});
