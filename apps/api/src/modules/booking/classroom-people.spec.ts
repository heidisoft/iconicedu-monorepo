import { readClassroomPeople } from './classroom-people';

const person = (profileId: string, role: string) => ({
  profileId,
  accountId: `account-${profileId}`,
  role,
  displayName: profileId,
  avatarUrl: null,
  themeKey: null,
});
const read = (people: unknown[], payingGuardianAccountId: string | null = null) =>
  readClassroomPeople({ $queryRaw: jest.fn().mockResolvedValue(people) } as never, {
    orgId: 'org',
    tutorProfileId: 'tutor',
    learnerProfileId: 'learner',
    billingFamilyId: 'family',
    payingGuardianAccountId,
  });
const tutor = person('tutor', 'educator');
const learner = person('learner', 'child');
const guardians = ['c', 'a', 'b'].map((id) => person(id, 'guardian'));

it('lists the paying guardian first, then the others in a stable order', async () => {
  const people = await read([...guardians, learner, tutor], 'account-b');
  expect(people.tutor).toMatchObject({ profileId: 'tutor', kind: 'educator' });
  expect(people.learner).toMatchObject({ profileId: 'learner', kind: 'child' });
  expect(people.guardians.map((row) => row.profileId)).toEqual(['b', 'a', 'c']);
});

it('keeps the same order when nobody is paying yet', async () => {
  const people = await read([...guardians, learner, tutor]);
  expect(people.guardians.map((row) => row.profileId)).toEqual(['a', 'b', 'c']);
});

it.each([
  ['tutor', [learner]],
  ['learner', [tutor]],
])('fails when the %s profile is gone', async (_who, people) => {
  await expect(read(people)).rejects.toThrow('The tutor or learner profile is missing');
});
