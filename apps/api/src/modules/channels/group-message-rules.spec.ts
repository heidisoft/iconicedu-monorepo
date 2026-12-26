import { planGroup, type GroupFacts, type GroupPerson } from './group-message-rules';

const person = (id: string, kind: string): GroupPerson => ({
  profileId: id,
  accountId: `${id}-acct`,
  kind,
  name: id,
});
const mum = person('Mum', 'guardian');
const dad = person('Dad', 'guardian');
const kid = person('Kid', 'child');
const sister = person('Sister', 'child');
const neighbour = person('Neighbour', 'guardian');
const tutor = person('Tutor', 'educator');
const staff = person('Staff', 'staff');
const link = (guardian: GroupPerson, child: GroupPerson) => ({
  guardianAccountId: guardian.accountId!,
  childAccountId: child.accountId!,
});

const facts = (over: Partial<GroupFacts> = {}): GroupFacts => ({
  startedByStaff: false,
  studentsMayMessage: true,
  // Mum and Dad are separated: only their child connects them.
  familyLinks: [link(mum, kid), link(dad, kid), link(mum, sister)],
  guardians: new Map([mum, dad].map((guardian) => [guardian.accountId!, guardian])),
  taughtBy: new Map([[tutor.profileId, new Set([kid.profileId])]]),
  ...over,
});
const names = (chosen: GroupPerson[], over?: Partial<GroupFacts>) => {
  const plan = planGroup(chosen, facts(over));
  return plan.problem ?? plan.people.map(({ name }) => name).join(' ');
};

describe('planGroup', () => {
  it('counts separated parents of one child as one family, without the child', () => {
    expect(names([mum, dad, staff])).toBe('Mum Dad Staff');
    expect(names([mum, neighbour, staff])).toMatch(/one family/);
  });

  it('lets only staff bring families together', () => {
    expect(names([staff, mum, neighbour], { startedByStaff: true })).toBe(
      'Staff Mum Neighbour',
    );
  });

  it('adds one parent for a student who has none there', () => {
    expect(names([tutor, staff, kid])).toBe('Tutor Staff Kid Mum');
    expect(names([tutor, dad, kid])).toBe('Tutor Dad Kid');
    // Mum comes once for both children.
    const plan = planGroup([tutor, kid, sister], facts());
    expect(plan.problem === null && plan.addedGuardians).toEqual([mum]);
  });

  it('refuses a student whose parents can’t take part, even for staff', () => {
    for (const startedByStaff of [true, false]) {
      expect(
        names([tutor, staff, kid], { startedByStaff, guardians: new Map() }),
      ).toMatch(/Kid can only join with a parent/);
    }
  });

  it('follows the student messaging rule unless staff start the group', () => {
    expect(names([mum, tutor, kid], { studentsMayMessage: false })).toMatch(
      /Students can’t/,
    );
    expect(
      names([staff, mum, kid], { studentsMayMessage: false, startedByStaff: true }),
    ).toBe('Staff Mum Kid');
  });

  it('needs each tutor to teach someone there, when a family is there', () => {
    const other = person('Other tutor', 'educator');
    expect(names([mum, kid, tutor])).toBe('Mum Kid Tutor');
    expect(names([mum, kid, tutor, other])).toMatch(/Other tutor doesn’t teach/);
    expect(names([tutor, other, staff])).toBe('Tutor Other tutor Staff');
  });

  it('holds nine people, counting the parent who is added', () => {
    const colleagues = Array.from({ length: 8 }, (_, n) => person(`S${n}`, 'staff'));
    expect(names([...colleagues, mum])).toMatch(/Mum/);
    expect(names([...colleagues, kid])).toMatch(/can hold 9 people/);
  });
});
