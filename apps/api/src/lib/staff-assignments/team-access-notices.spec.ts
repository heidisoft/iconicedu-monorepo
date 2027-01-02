import { teamAccessChanges, teamAccessCopy } from './team-access-notices';

describe('teamAccessChanges', () => {
  const before = { memberProfileIds: ['sam', 'rae'], permissions: ['classrooms.view'] };

  it('tells people who join or leave a team that grants something', () => {
    expect(
      teamAccessChanges(
        before,
        { memberProfileIds: ['sam', 'lou'], permissions: ['classrooms.view'] },
        false,
      ),
    ).toEqual([
      {
        profileId: 'rae',
        gained: [],
        lost: ['classrooms.view'],
        looksAfterChanged: false,
      },
      {
        profileId: 'lou',
        gained: ['classrooms.view'],
        lost: [],
        looksAfterChanged: false,
      },
    ]);
  });

  it('tells every member what the team’s permissions gained and lost', () => {
    expect(
      teamAccessChanges(
        before,
        {
          memberProfileIds: ['sam', 'rae'],
          permissions: ['classrooms.attendance'],
        },
        false,
      ).map(({ profileId, gained, lost }) => ({ profileId, gained, lost })),
    ).toEqual([
      { profileId: 'sam', gained: ['classrooms.attendance'], lost: ['classrooms.view'] },
      { profileId: 'rae', gained: ['classrooms.attendance'], lost: ['classrooms.view'] },
    ]);
  });

  it('tells members when what a granting team looks after changes, and nobody otherwise', () => {
    expect(teamAccessChanges(before, before, true)).toHaveLength(2);
    expect(teamAccessChanges(before, before, false)).toEqual([]);
    const plain = { memberProfileIds: ['sam'], permissions: [] };
    expect(
      teamAccessChanges(
        plain,
        { memberProfileIds: ['sam', 'lou'], permissions: [] },
        true,
      ),
    ).toEqual([]);
  });

  it('takes everything away when the team is archived', () => {
    expect(
      teamAccessChanges(before, { memberProfileIds: [], permissions: [] }, false).map(
        (change) => change.lost,
      ),
    ).toEqual([['classrooms.view'], ['classrooms.view']]);
  });
});

describe('teamAccessCopy', () => {
  it('names the team and the permissions, as the Roles page does', () => {
    expect(
      teamAccessCopy({
        teamName: 'North pod',
        gained: ['classrooms.attendance'],
        lost: ['classrooms.view', 'not.a.key'],
      }),
    ).toEqual({
      title: 'What you can do through North pod changed',
      summary: 'Added: Attendance. Taken away: View classrooms.',
    });
  });

  it('says when only what it looks after changed', () => {
    expect(
      teamAccessCopy({ teamName: 'North pod', looksAfterChanged: true }).summary,
    ).toBe('It looks after different classrooms, families or tutors now.');
  });
});
