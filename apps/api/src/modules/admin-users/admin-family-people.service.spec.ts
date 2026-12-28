import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { requireOrgPermissionOn } from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import {
  AdminFamilyPeopleService,
  linksForNewPeople,
  readFamilyClasses,
  removalBlocker,
  type FamilyLink,
} from './admin-family-people.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/team-access', () => ({
  holdsPermissionOn: jest.fn(),
  requireOrgPermissionOn: jest.fn(),
}));

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [ORG, FAMILY, MUM, DAD, KID, SIS, ACTOR] = [1, 2, 3, 4, 5, 6, 7].map(id);
const link = (
  guardian: string,
  child: string,
  relation: FamilyLink['relation'] = 'guardian',
): FamilyLink => ({ guardian_account_id: guardian, child_account_id: child, relation });

type Answer = { data?: unknown; count?: number };
type Call = { table: string; op: string; payload?: unknown; filters: unknown[][] };

/** A Supabase stand-in that answers by table and records writes. */
function fakeDb(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, op: 'select', filters: [] };
    calls.push(call);
    const answer = { data: [], count: 0, error: null, ...answers[table] };
    const query: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve(answer),
    };
    for (const op of ['update', 'upsert'])
      query[op] = (payload: unknown) => {
        Object.assign(call, { op, payload });
        return query;
      };
    for (const method of [
      'select',
      'eq',
      'in',
      'is',
      'not',
      'order',
      'returns',
      'maybeSingle',
    ])
      query[method] = (...args: unknown[]) => {
        call.filters.push([method, ...args]);
        return query;
      };
    return query;
  };
  return { from, calls };
}

const profile = (accountId: string, kind: string, name: string) => ({
  id: `profile-${name}`,
  account_id: accountId,
  kind,
  display_name: name,
  first_name: name,
  last_name: 'Rivera',
});

function setup(
  links: FamilyLink[],
  answers: Record<string, Answer> = {},
  archivedAt: string | null = null,
) {
  const db = fakeDb({
    families: { data: { id: FAMILY, archived_at: archivedAt } },
    family_links: { data: links },
    profiles: {
      data: [
        profile(MUM, 'guardian', 'Ana'),
        profile(DAD, 'guardian', 'Leo'),
        profile(KID, 'child', 'Maya'),
        profile(SIS, 'child', 'Zoe'),
      ],
    },
    accounts: {
      data: [
        {
          id: MUM,
          auth_user_id: 'auth-mum',
          email: 'ana@example.test',
          phone_e164: 'not checked',
          primary_role: 'staff',
          role_status: 'active',
        },
        {
          id: KID,
          auth_user_id: null,
          email: null,
          phone_e164: null,
          primary_role: null,
          role_status: null,
        },
      ],
    },
    child_profile_grade_level: {
      data: [{ profile_id: 'profile-Maya', grade_id: 'grade_3' }],
    },
    ...answers,
  });
  jest.mocked(createSupabaseServiceClient).mockReturnValue(db as never);
  const users = { updateAccount: jest.fn(), saveProfileDetails: jest.fn() };
  const audit = { record: jest.fn() };
  return {
    db,
    users,
    audit,
    writes: () => db.calls.filter((call) => call.op !== 'select'),
    service: new AdminFamilyPeopleService(users as never, audit as never),
  };
}

beforeEach(() => {
  jest
    .mocked(requireOrgPermissionOn)
    .mockReset()
    .mockResolvedValue({ accountId: ACTOR } as never);
});

describe('linksForNewPeople', () => {
  const links = [link(MUM, KID), link(MUM, SIS)];
  it('links a guardian to every child and a child to every guardian', () => {
    expect(linksForNewPeople(links, { guardianId: DAD })).toEqual([
      { guardianId: DAD, childId: KID },
      { guardianId: DAD, childId: SIS },
    ]);
    expect(linksForNewPeople([link(MUM, KID)], { childId: SIS })).toEqual([
      { guardianId: MUM, childId: SIS },
    ]);
  });
  it('links the first two people to each other', () => {
    expect(linksForNewPeople([], { guardianId: MUM, childId: KID })).toEqual([
      { guardianId: MUM, childId: KID },
    ]);
    expect(linksForNewPeople([], { guardianId: MUM })).toEqual([]);
  });
});

describe('removalBlocker', () => {
  it('keeps at least one guardian and one child', () => {
    expect(removalBlocker([link(MUM, KID)], MUM)).toMatch(/only guardian/);
    expect(removalBlocker([link(MUM, KID)], KID)).toMatch(/only child/);
    expect(removalBlocker([link(MUM, KID), link(DAD, KID)], MUM)).toBeNull();
  });
  it('never takes someone else out along with them', () => {
    expect(removalBlocker([link(MUM, KID), link(DAD, SIS)], MUM)).toMatch(
      /linked only to this person/,
    );
  });
});

describe('updatePerson', () => {
  it('keeps what was not sent, their role, and says who changed what', async () => {
    const { service, users, audit } = setup([link(MUM, KID)]);
    await service.updatePerson('auth', ORG, FAMILY, MUM, { firstName: 'Anna' });
    expect(users.updateAccount).toHaveBeenCalledWith(
      'auth',
      ORG,
      MUM,
      expect.objectContaining({
        firstName: 'Anna',
        lastName: 'Rivera',
        displayName: 'Ana',
        email: 'ana@example.test',
        primaryRole: 'staff',
        roleStatus: 'active',
        account: {},
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'family.person_updated',
        actorAccountId: ACTOR,
        targetId: FAMILY,
        before: { firstName: 'Ana' },
        after: { firstName: 'Anna' },
        details: { name: 'Ana', fields: ['firstName'] },
      }),
    );
  });

  it('keeps contact details out of the history', async () => {
    const { service, audit } = setup([link(MUM, KID)]);
    await service.updatePerson('auth', ORG, FAMILY, MUM, { email: 'new@example.test' });
    const event = audit.record.mock.calls[0][0];
    expect(event.details.fields).toEqual(['email']);
    expect(JSON.stringify(event)).not.toContain('example.test');
  });

  it('saves only the grade when only the grade changed', async () => {
    const { service, users } = setup([link(MUM, KID)]);
    await service.updatePerson('auth', ORG, FAMILY, KID, { gradeLevel: 'grade_4' });
    expect(users.updateAccount).not.toHaveBeenCalled();
    expect(users.saveProfileDetails).toHaveBeenCalledWith('auth', ORG, 'profile-Maya', {
      kind: 'child',
      gradeLevel: 'grade_4',
    });
  });

  it('does nothing when nothing changed', async () => {
    const { service, users, audit } = setup([link(MUM, KID)]);
    await expect(
      service.updatePerson('auth', ORG, FAMILY, MUM, { firstName: 'Ana' }),
    ).resolves.toEqual({ familyId: FAMILY, changed: false });
    expect(users.updateAccount).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('refuses a missing name, a guardian’s grade and someone outside the family', async () => {
    const { service } = setup([link(MUM, KID)]);
    await expect(
      service.updatePerson('auth', ORG, FAMILY, MUM, { displayName: ' ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updatePerson('auth', ORG, FAMILY, MUM, { gradeLevel: 'grade_4' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updatePerson('auth', ORG, FAMILY, DAD, { firstName: 'Leo' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses while the family is archived', async () => {
    const { service } = setup([link(MUM, KID)], {}, '2026-12-01T00:00:00Z');
    await expect(
      service.updatePerson('auth', ORG, FAMILY, MUM, { firstName: 'Anna' }),
    ).rejects.toThrow('Restore this family');
  });
});

describe('addPeople', () => {
  it('links a new guardian to every child and records it', async () => {
    const { service, writes, audit } = setup([link(MUM, KID), link(MUM, SIS)]);
    await service.addPeople('auth', ORG, FAMILY, {
      guardianId: DAD,
      relation: 'caregiver',
    });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      table: 'family_links',
      op: 'upsert',
      payload: [
        { guardian_account_id: DAD, child_account_id: KID, deleted_at: null },
        { guardian_account_id: DAD, child_account_id: SIS, relation: 'caregiver' },
      ],
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'family.person_added',
        subjectAccountIds: [DAD],
        details: { name: 'Leo', role: 'guardian', relation: 'caregiver' },
      }),
    );
  });

  it('needs Edit users on the person as well as the family', async () => {
    const { service, writes } = setup([link(MUM, KID)]);
    jest.mocked(requireOrgPermissionOn).mockImplementation((async (
      _auth: string,
      _org: string,
      _permission: string,
      target: object,
    ) => {
      if ('accountId' in target) throw new ForbiddenException();
      return { accountId: ACTOR };
    }) as never);
    await expect(
      service.addPeople('auth', ORG, FAMILY, { guardianId: DAD, relation: 'guardian' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes()).toEqual([]);
  });

  it('refuses the wrong kind of account, someone already there, and half a family', async () => {
    const { service } = setup([link(MUM, KID)]);
    const add = (body: object) =>
      service.addPeople('auth', ORG, FAMILY, { relation: 'guardian', ...body });
    await expect(add({ guardianId: SIS })).rejects.toBeInstanceOf(BadRequestException);
    await expect(add({ childId: KID })).rejects.toBeInstanceOf(ConflictException);
    await expect(add({})).rejects.toBeInstanceOf(BadRequestException);
    const empty = setup([]);
    await expect(
      empty.service.addPeople('auth', ORG, FAMILY, {
        guardianId: MUM,
        relation: 'guardian',
      }),
    ).rejects.toThrow('Choose a child too');
  });
});

describe('removePerson', () => {
  const links = [link(MUM, KID), link(DAD, KID), link(MUM, SIS), link(DAD, SIS)];

  it('ends their links and keeps their account', async () => {
    const { service, writes, audit } = setup(links);
    await service.removePerson('auth', ORG, FAMILY, DAD);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      table: 'family_links',
      op: 'update',
      payload: { deleted_by: ACTOR },
    });
    expect(writes()[0].filters).toContainEqual(['eq', 'guardian_account_id', DAD]);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'family.person_removed' }),
    );
  });

  it('refuses a child whose classes the family pays for or is booking', async () => {
    const paying = setup(links, { tutoring_enrollments: { count: 1 } });
    await expect(paying.service.removePerson('auth', ORG, FAMILY, KID)).rejects.toThrow(
      /pays for this child/,
    );
    const booking = setup(links, { booking_holds: { count: 1 } });
    await expect(booking.service.removePerson('auth', ORG, FAMILY, KID)).rejects.toThrow(
      /booking a class/,
    );
    expect([...paying.writes(), ...booking.writes()]).toEqual([]);
  });
});

describe('setRelation', () => {
  const pair = { guardianId: MUM, childId: KID };

  it('changes a relation without touching what the guardian may do', async () => {
    const { service, writes, audit } = setup([link(MUM, KID)]);
    await service.setRelation('auth', ORG, FAMILY, { ...pair, relation: 'relative' });
    const [row] = writes()[0].payload as Array<Record<string, unknown>>;
    expect(row.relation).toBe('relative');
    expect(row).not.toHaveProperty('permissions_scope');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'family.relation_changed',
        details: {
          guardianName: 'Ana',
          childName: 'Maya',
          previous: 'guardian',
          relation: 'relative',
        },
      }),
    );
  });

  it('unlinks two people only while both stay in the family', async () => {
    const lone = setup([link(MUM, KID)]);
    await expect(
      lone.service.setRelation('auth', ORG, FAMILY, { ...pair, relation: null }),
    ).rejects.toBeInstanceOf(ConflictException);
    const more = setup([link(MUM, KID), link(MUM, SIS), link(DAD, KID)]);
    await more.service.setRelation('auth', ORG, FAMILY, { ...pair, relation: null });
    expect(more.writes()[0]).toMatchObject({ op: 'update' });
  });
});

describe('readFamilyClasses', () => {
  it('lists each child’s classes, with how the family’s are billed', async () => {
    const db = fakeDb({
      profiles: { data: [{ id: 'maya', display_name: 'Maya' }] },
      learning_space_participants: {
        data: [
          { learning_space_id: 'art', profile_id: 'maya' },
          { learning_space_id: 'math', profile_id: 'maya' },
        ],
      },
      tutoring_enrollments: {
        data: [
          { classroom_id: 'math', learner_profile_id: 'maya', status: 'withdrawn' },
          { classroom_id: 'math', learner_profile_id: 'maya', status: 'active' },
        ],
      },
      learning_spaces: {
        data: [
          { id: 'math', title: 'Math', archived_at: null },
          { id: 'art', title: 'Art', archived_at: '2026-12-01' },
        ],
      },
    });
    await expect(
      readFamilyClasses(db as never, ORG, FAMILY, [link(MUM, KID)]),
    ).resolves.toEqual([
      {
        classroomId: 'math',
        title: 'Math',
        learnerName: 'Maya',
        billingStatus: 'active',
        archived: false,
      },
      {
        classroomId: 'art',
        title: 'Art',
        learnerName: 'Maya',
        billingStatus: null,
        archived: true,
      },
    ]);
  });
});
