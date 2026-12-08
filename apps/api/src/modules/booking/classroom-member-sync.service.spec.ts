import { planGuardianSync } from './classroom-member-sync.service';

const guardian = (profileId: string) => ({
  profileId,
  kind: 'guardian' as const,
  displayName: profileId,
  avatarUrl: null,
  themeKey: null,
});

describe('planGuardianSync', () => {
  it('adds newly linked guardians and removes unlinked ones', () => {
    const plan = planGuardianSync(
      [guardian('guardian-a'), guardian('guardian-new')],
      [
        { profileId: 'tutor-a', kind: 'educator' },
        { profileId: 'learner-a', kind: 'child' },
        { profileId: 'guardian-a', kind: 'guardian' },
        { profileId: 'guardian-gone', kind: 'guardian' },
      ],
    );
    expect(plan.add.map((member) => member.profileId)).toEqual(['guardian-new']);
    expect(plan.removeProfileIds).toEqual(['guardian-gone']);
  });

  it('never removes the tutor, the learner or members staff added in other roles', () => {
    const plan = planGuardianSync(
      [],
      [
        { profileId: 'tutor-a', kind: 'educator' },
        { profileId: 'learner-a', kind: 'child' },
        { profileId: 'staff-a', kind: 'staff' },
      ],
    );
    expect(plan).toEqual({ add: [], removeProfileIds: [] });
  });

  it('only adds guardians to a classroom activated from before billing', () => {
    const plan = planGuardianSync(
      [guardian('guardian-new')],
      [
        { profileId: 'guardian-other-family', kind: 'guardian' },
        { profileId: 'learner-a', kind: 'child' },
      ],
      { removeUnlinked: false },
    );
    expect(plan.add.map((member) => member.profileId)).toEqual(['guardian-new']);
    expect(plan.removeProfileIds).toEqual([]);
  });
});
