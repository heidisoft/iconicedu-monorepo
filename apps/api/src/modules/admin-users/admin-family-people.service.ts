import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  gradeLabel,
  parseGradeLevel,
  type AccountRoleStatus,
  type AdminFamilyClassVM,
  type AdminFamilyPeopleResult,
  type AdminFamilyPersonVM,
  type FamilyPersonRole,
  type FamilyRelation,
  type RoleKey,
} from '@iconicedu/shared-types';
import { requireOrgPermissionOn } from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { AuditService } from '@iconicedu/api/modules/audit/audit.service';
import { parseAdminAccountUpdate } from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RELATIONS: readonly FamilyRelation[] = [
  'guardian',
  'legal_guardian',
  'caregiver',
  'relative',
  'other',
];

export type FamilyLink = {
  guardian_account_id: string;
  child_account_id: string;
  relation: FamilyRelation;
};
type Pair = { guardianId: string; childId: string };
type Failure = { message: string } | null;

function ok<T>(result: { data: T; error: Failure }, message: string): T {
  if (result.error) throw new InternalServerErrorException(message);
  return result.data;
}

function asBody(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new BadRequestException('Invalid request');
  return input as Record<string, unknown>;
}

function parseId(value: unknown, what: string): string {
  if (typeof value !== 'string' || !UUID.test(value))
    throw new BadRequestException(`Choose ${what}`);
  return value.toLowerCase();
}

export function parseRelation(value: unknown): FamilyRelation {
  if (!RELATIONS.includes(value as FamilyRelation))
    throw new BadRequestException('Choose how they are related');
  return value as FamilyRelation;
}

const guardiansOf = (links: FamilyLink[]) => [
  ...new Set(links.map((link) => link.guardian_account_id)),
];
const childrenOf = (links: FamilyLink[]) => [
  ...new Set(links.map((link) => link.child_account_id)),
];

/** The links that adding these people makes: each with everyone of the other role. */
export function linksForNewPeople(
  links: FamilyLink[],
  added: { guardianId?: string; childId?: string },
): Pair[] {
  const pairs = new Map<string, Pair>();
  const pair = (guardianId: string, childId: string) =>
    pairs.set(`${guardianId}:${childId}`, { guardianId, childId });
  const { guardianId, childId } = added;
  if (guardianId) childrenOf(links).forEach((child) => pair(guardianId, child));
  if (childId) guardiansOf(links).forEach((guardian) => pair(guardian, childId));
  if (guardianId && childId) pair(guardianId, childId);
  return [...pairs.values()];
}

/** Why this person can't be taken out of the family, or null when they can. */
export function removalBlocker(links: FamilyLink[], accountId: string): string | null {
  const left = links.filter(
    (link) =>
      link.guardian_account_id !== accountId && link.child_account_id !== accountId,
  );
  if (!left.length) {
    const isGuardian = guardiansOf(links).includes(accountId);
    return isGuardian
      ? 'This is the family’s only guardian. Add another guardian first, or archive the family.'
      : 'This is the family’s only child. Add another child first, or archive the family.';
  }
  // Someone linked only to this person would leave the family without being asked.
  const people = new Set([...guardiansOf(links), ...childrenOf(links)]);
  const staying = new Set([...guardiansOf(left), ...childrenOf(left)]);
  people.delete(accountId);
  return [...people].every((id) => staying.has(id))
    ? null
    : 'Someone in this family is linked only to this person. Say how they are related to someone else in the family first.';
}

/** A family's people, whom staff edit on its page (ADR-042 §8). */
@Injectable()
export class AdminFamilyPeopleService {
  constructor(
    private readonly users: AdminUsersService,
    private readonly audit: AuditService,
  ) {}

  /** `PATCH families/:familyId/people/:accountId`: needs `users.update` on the family. */
  async updatePerson(
    authUserId: string,
    orgId: string,
    familyId: string,
    accountId: string,
    input: unknown,
  ): Promise<AdminFamilyPeopleResult> {
    const body = asBody(input);
    const { db, links, actorAccountId } = await this.open(authUserId, orgId, familyId);
    const role = roleIn(links, accountId);
    if (!role) throw new NotFoundException('This person is not in the family');
    const before = (await readPeople(db, orgId, links, [accountId]))[0];
    if (!before) throw new NotFoundException('This person is not in the family');

    // What wasn't sent stays as it is.
    const fields = {
      displayName: before.displayName,
      firstName: before.firstName,
      lastName: before.lastName,
      email: before.email,
      ...Object.fromEntries(
        ['displayName', 'firstName', 'lastName', 'email', 'phoneE164']
          .filter((key) => body[key] !== undefined)
          .map((key) => [key, body[key]]),
      ),
    };
    const parsed = {
      ...parseAdminAccountUpdate(fields),
      // Their role isn't edited here.
      primaryRole: before.primaryRole as RoleKey | null,
      roleStatus: (before.roleStatus ?? 'unassigned') as AccountRoleStatus,
    };
    if (!parsed.displayName) throw new BadRequestException('Give this person a name.');
    let grade: string | null = null;
    if (body.gradeLevel !== undefined) {
      if (role !== 'child') throw new BadRequestException('Only a child has a grade');
      grade =
        typeof body.gradeLevel === 'string' ? parseGradeLevel(body.gradeLevel) : null;
      if (!grade) throw new BadRequestException('Choose a grade');
    }

    const was: Record<string, string | null> = {
      displayName: before.displayName,
      firstName: before.firstName,
      lastName: before.lastName,
      email: before.email?.toLowerCase() ?? null,
      phoneE164: before.phoneE164,
      gradeLevel: before.gradeLevel,
    };
    const now: Record<string, string | null> = {
      displayName: parsed.displayName,
      firstName: parsed.firstName,
      lastName: parsed.lastName,
      email: parsed.email,
      phoneE164:
        parsed.account.phone_e164 === undefined
          ? before.phoneE164
          : parsed.account.phone_e164,
      gradeLevel: grade ?? before.gradeLevel,
    };
    const changed = Object.keys(now).filter((key) => now[key] !== was[key]);
    if (!changed.length) return { familyId, changed: false };

    if (changed.some((key) => key !== 'gradeLevel'))
      await this.users.updateAccount(authUserId, orgId, accountId, parsed);
    if (changed.includes('gradeLevel'))
      await this.users.saveProfileDetails(authUserId, orgId, before.profileId, {
        kind: 'child',
        gradeLevel: grade,
      });

    // The family's history says that contact details changed, not what they are: a team
    // that looks after the family may read it without seeing people's accounts.
    const shown = changed.filter((key) => key !== 'email' && key !== 'phoneE164');
    const label = (values: Record<string, string | null>) =>
      Object.fromEntries(
        shown.map((key) => [
          key === 'gradeLevel' ? 'grade' : key,
          key === 'gradeLevel' ? gradeName(values[key]) : values[key],
        ]),
      );
    await this.audit.record({
      orgId,
      actorAccountId,
      action: 'family.person_updated',
      targetType: 'family',
      targetId: familyId,
      subjectAccountIds: [accountId],
      ...(shown.length ? { before: label(was), after: label(now) } : {}),
      details: { name: parsed.displayName, fields: changed },
    });
    return { familyId, changed: true };
  }

  /**
   * `POST families/:familyId/people`: needs `users.update` on the family and on each
   * person added, so a team can't pull in someone it doesn't look after.
   */
  async addPeople(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: unknown,
  ): Promise<AdminFamilyPeopleResult> {
    const body = asBody(input);
    const relation = parseRelation(body.relation);
    const guardianId =
      body.guardianId === undefined ? undefined : parseId(body.guardianId, 'a guardian');
    const childId =
      body.childId === undefined ? undefined : parseId(body.childId, 'a child');
    if (!guardianId && !childId) throw new BadRequestException('Choose who to add');
    if (guardianId === childId)
      throw new BadRequestException('A guardian and a child are two people');

    const { db, links, actorAccountId } = await this.open(authUserId, orgId, familyId);
    const added = [
      ...(guardianId ? [{ accountId: guardianId, role: 'guardian' as const }] : []),
      ...(childId ? [{ accountId: childId, role: 'child' as const }] : []),
    ];
    for (const person of added) {
      if (roleIn(links, person.accountId))
        throw new ConflictException('This person is already in the family');
      await requireOrgPermissionOn(authUserId, orgId, 'users.update', {
        accountId: person.accountId,
      });
    }
    const names = await namesOf(db, orgId, added);
    const pairs = linksForNewPeople(links, { guardianId, childId });
    if (!pairs.length)
      throw new ConflictException(
        guardianId
          ? 'This family has no children yet. Choose a child too.'
          : 'This family has no guardians yet. Choose a guardian too.',
      );
    await saveLinks(db, { orgId, familyId, actorAccountId, relation, pairs });
    for (const person of added)
      await this.audit.record({
        orgId,
        actorAccountId,
        action: 'family.person_added',
        targetType: 'family',
        targetId: familyId,
        subjectAccountIds: [person.accountId],
        details: { name: names.get(person.accountId), role: person.role, relation },
      });
    return { familyId, changed: true };
  }

  /** `DELETE families/:familyId/people/:accountId`: keeps their account. */
  async removePerson(
    authUserId: string,
    orgId: string,
    familyId: string,
    accountId: string,
  ): Promise<AdminFamilyPeopleResult> {
    const { db, links, actorAccountId } = await this.open(authUserId, orgId, familyId);
    const role = roleIn(links, accountId);
    if (!role) return { familyId, changed: false };
    const blocker =
      removalBlocker(links, accountId) ??
      (role === 'child' ? await classBlocker(db, orgId, familyId, accountId) : null);
    if (blocker) throw new ConflictException(blocker);
    const names = await namesOf(db, orgId, [{ accountId, role }], false);

    const at = new Date().toISOString();
    ok(
      await db
        .from('family_links')
        .update({ deleted_at: at, deleted_by: actorAccountId })
        .eq('org_id', orgId)
        .eq('family_id', familyId)
        .eq(role === 'child' ? 'child_account_id' : 'guardian_account_id', accountId)
        .is('deleted_at', null),
      'Could not remove this person from the family',
    );
    await this.audit.record({
      orgId,
      actorAccountId,
      action: 'family.person_removed',
      targetType: 'family',
      targetId: familyId,
      subjectAccountIds: [accountId],
      details: { name: names.get(accountId), role },
    });
    return { familyId, changed: true };
  }

  /** `PUT families/:familyId/links`: how two people of the family are related. */
  async setRelation(
    authUserId: string,
    orgId: string,
    familyId: string,
    input: unknown,
  ): Promise<AdminFamilyPeopleResult> {
    const body = asBody(input);
    const guardianId = parseId(body.guardianId, 'a guardian');
    const childId = parseId(body.childId, 'a child');
    const relation = body.relation === null ? null : parseRelation(body.relation);
    const { db, links, actorAccountId } = await this.open(authUserId, orgId, familyId);
    if (!guardiansOf(links).includes(guardianId) || !childrenOf(links).includes(childId))
      throw new NotFoundException('These people are not both in the family');
    const isThis = (link: FamilyLink) =>
      link.guardian_account_id === guardianId && link.child_account_id === childId;
    const current = links.find(isThis)?.relation ?? null;
    if (current === relation) return { familyId, changed: false };

    if (relation) {
      await saveLinks(db, {
        orgId,
        familyId,
        actorAccountId,
        relation,
        pairs: [{ guardianId, childId }],
        keepAccess: current !== null,
      });
    } else {
      const left = links.filter((link) => !isThis(link));
      if (!guardiansOf(left).includes(guardianId) || !childrenOf(left).includes(childId))
        throw new ConflictException(
          'One of them is linked to nobody else in this family. Remove that person from the family instead.',
        );
      ok(
        await db
          .from('family_links')
          .update({ deleted_at: new Date().toISOString(), deleted_by: actorAccountId })
          .eq('org_id', orgId)
          .eq('family_id', familyId)
          .eq('guardian_account_id', guardianId)
          .eq('child_account_id', childId)
          .is('deleted_at', null),
        'Could not save how they are related',
      );
    }
    const names = await namesOf(
      db,
      orgId,
      [
        { accountId: guardianId, role: 'guardian' },
        { accountId: childId, role: 'child' },
      ],
      false,
    );
    await this.audit.record({
      orgId,
      actorAccountId,
      action: 'family.relation_changed',
      targetType: 'family',
      targetId: familyId,
      subjectAccountIds: [guardianId, childId],
      details: {
        guardianName: names.get(guardianId),
        childName: names.get(childId),
        previous: current,
        relation,
      },
    });
    return { familyId, changed: true };
  }

  /** Checks the reader may edit this family and that it isn't archived. */
  private async open(authUserId: string, orgId: string, familyId: string) {
    const access = await requireOrgPermissionOn(authUserId, orgId, 'users.update', {
      familyId,
    });
    const db = createSupabaseServiceClient();
    const [family, links] = await Promise.all([
      db
        .from('families')
        .select('id, archived_at')
        .eq('org_id', orgId)
        .eq('id', familyId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string; archived_at: string | null }>(),
      db
        .from('family_links')
        .select('guardian_account_id, child_account_id, relation')
        .eq('org_id', orgId)
        .eq('family_id', familyId)
        .is('deleted_at', null)
        .returns<FamilyLink[]>(),
    ]);
    const found = ok(family, 'Could not load the family');
    if (!found) throw new NotFoundException('Family not found');
    if (found.archived_at)
      throw new ConflictException('Restore this family to change its people.');
    return {
      db,
      links: ok(links, 'Could not load the family') ?? [],
      actorAccountId: access.accountId,
    };
  }
}

function roleIn(links: FamilyLink[], accountId: string): FamilyPersonRole | null {
  if (guardiansOf(links).includes(accountId)) return 'guardian';
  return childrenOf(links).includes(accountId) ? 'child' : null;
}

function gradeName(grade: string | null | undefined): string | null {
  const parsed = grade ? parseGradeLevel(grade) : null;
  return parsed ? gradeLabel(parsed) : null;
}

/** Saves links, bringing back any that were removed before. */
async function saveLinks(
  db: ServiceClient,
  input: {
    orgId: string;
    familyId: string;
    actorAccountId: string;
    relation: FamilyRelation;
    pairs: Pair[];
    /** The link is there already: leave what the guardian may do as it is. */
    keepAccess?: boolean;
  },
) {
  ok(
    await db.from('family_links').upsert(
      input.pairs.map((pair) => ({
        org_id: input.orgId,
        family_id: input.familyId,
        guardian_account_id: pair.guardianId,
        child_account_id: pair.childId,
        relation: input.relation,
        ...(input.keepAccess ? {} : { permissions_scope: null }),
        deleted_at: null,
        deleted_by: null,
        updated_by: input.actorAccountId,
      })),
      { onConflict: 'org_id,family_id,guardian_account_id,child_account_id' },
    ),
    'Could not save the family’s people',
  );
}

/** Each person's name; refuses someone without the profile the role needs. */
async function namesOf(
  db: ServiceClient,
  orgId: string,
  people: Array<{ accountId: string; role: FamilyPersonRole }>,
  required = true,
): Promise<Map<string, string>> {
  const profiles =
    ok(
      await db
        .from('profiles')
        .select('account_id, kind, display_name')
        .eq('org_id', orgId)
        .in(
          'account_id',
          people.map((person) => person.accountId),
        )
        .is('deleted_at', null)
        .returns<
          Array<{ account_id: string; kind: string; display_name: string | null }>
        >(),
      'Could not load the people',
    ) ?? [];
  const names = new Map<string, string>();
  for (const { accountId, role } of people) {
    const profile = profiles.find(
      (row) => row.account_id === accountId && row.kind === role,
    );
    if (!profile && required)
      throw new BadRequestException(
        role === 'guardian'
          ? 'Choose someone with a parent account'
          : 'Choose someone with a student account',
      );
    names.set(accountId, profile?.display_name?.trim() || 'Someone');
  }
  return names;
}

async function classBlocker(
  db: ServiceClient,
  orgId: string,
  familyId: string,
  accountId: string,
): Promise<string | null> {
  const profiles =
    ok(
      await db
        .from('profiles')
        .select('id')
        .eq('org_id', orgId)
        .eq('account_id', accountId)
        .eq('kind', 'child')
        .returns<Array<{ id: string }>>(),
      'Could not check the child’s classes',
    ) ?? [];
  if (!profiles.length) return null;
  const learners = profiles.map((profile) => profile.id);
  const [enrollments, holds] = await Promise.all([
    db
      .from('tutoring_enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .eq('billing_family_id', familyId)
      .in('learner_profile_id', learners)
      .in('status', ['active', 'paused']),
    db
      .from('booking_holds')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .eq('billing_family_id', familyId)
      .in('learner_profile_id', learners)
      .eq('status', 'held'),
  ]);
  if (enrollments.error || holds.error)
    throw new InternalServerErrorException('Could not check the child’s classes');
  if ((enrollments.count ?? 0) > 0)
    return 'This family still pays for this child’s classes. Withdraw them before removing the child.';
  if ((holds.count ?? 0) > 0)
    return 'This family is booking a class for this child. Release the hold before removing the child.';
  return null;
}

type EditablePerson = AdminFamilyPersonVM & {
  profileId: string;
  primaryRole: string | null;
  roleStatus: string | null;
};

/** The people's details, read with the service client for someone who may edit them. */
export async function readPeople(
  db: ServiceClient,
  orgId: string,
  links: FamilyLink[],
  only?: string[],
): Promise<EditablePerson[]> {
  const ids = [...guardiansOf(links), ...childrenOf(links)].filter(
    (id) => !only || only.includes(id),
  );
  if (!ids.length) return [];
  const message = 'Could not load the family’s people';
  const [accounts, profiles] = await Promise.all([
    db
      .from('accounts')
      .select('id, auth_user_id, email, phone_e164, primary_role, role_status')
      .eq('org_id', orgId)
      .in('id', ids)
      .is('deleted_at', null)
      .returns<
        Array<{
          id: string;
          auth_user_id: string | null;
          email: string | null;
          phone_e164: string | null;
          primary_role: string | null;
          role_status: string | null;
        }>
      >(),
    db
      .from('profiles')
      .select('id, account_id, kind, display_name, first_name, last_name')
      .eq('org_id', orgId)
      .in('account_id', ids)
      .is('deleted_at', null)
      .returns<
        Array<{
          id: string;
          account_id: string;
          kind: string;
          display_name: string | null;
          first_name: string | null;
          last_name: string | null;
        }>
      >(),
  ]);
  const accountRows = ok(accounts, message) ?? [];
  const profileRows = ok(profiles, message) ?? [];
  const childIds = profileRows
    .filter((profile) => profile.kind === 'child')
    .map((profile) => profile.id);
  const grades = childIds.length
    ? (ok(
        await db
          .from('child_profile_grade_level')
          .select('profile_id, grade_id')
          .eq('org_id', orgId)
          .in('profile_id', childIds)
          .is('deleted_at', null)
          .returns<Array<{ profile_id: string; grade_id: string }>>(),
        message,
      ) ?? [])
    : [];
  return ids.flatMap((id) => {
    const role = roleIn(links, id)!;
    const account = accountRows.find((row) => row.id === id);
    const profile = profileRows.find((row) => row.account_id === id && row.kind === role);
    if (!account || !profile) return [];
    const grade = grades.find((row) => row.profile_id === profile.id)?.grade_id;
    return [
      {
        accountId: id,
        role,
        displayName: profile.display_name ?? '',
        firstName: profile.first_name,
        lastName: profile.last_name,
        email: account.email,
        phoneE164: account.phone_e164,
        gradeLevel: role === 'child' && grade ? parseGradeLevel(grade) : null,
        signsIn: Boolean(account.auth_user_id),
        profileId: profile.id,
        primaryRole: account.primary_role,
        roleStatus: account.role_status,
      },
    ];
  });
}

/** What the page gets: without the ids and roles only the API uses. */
export function toPersonVM({
  profileId: _profileId,
  primaryRole: _primaryRole,
  roleStatus: _roleStatus,
  ...person
}: EditablePerson): AdminFamilyPersonVM {
  return person;
}

/** The classes the family's children are in, and those this family pays for. */
export async function readFamilyClasses(
  db: ServiceClient,
  orgId: string,
  familyId: string,
  links: FamilyLink[],
): Promise<AdminFamilyClassVM[]> {
  const children = childrenOf(links);
  if (!children.length) return [];
  const message = 'Could not load the family’s classes';
  const learners =
    ok(
      await db
        .from('profiles')
        .select('id, display_name')
        .eq('org_id', orgId)
        .eq('kind', 'child')
        .in('account_id', children)
        .is('deleted_at', null)
        .returns<Array<{ id: string; display_name: string | null }>>(),
      message,
    ) ?? [];
  if (!learners.length) return [];
  const learnerIds = learners.map((learner) => learner.id);
  const [seats, enrollments] = await Promise.all([
    db
      .from('learning_space_participants')
      .select('learning_space_id, profile_id')
      .eq('org_id', orgId)
      .in('profile_id', learnerIds)
      .is('deleted_at', null)
      .returns<Array<{ learning_space_id: string; profile_id: string }>>(),
    db
      .from('tutoring_enrollments')
      .select('classroom_id, learner_profile_id, status')
      .eq('org_id', orgId)
      .eq('billing_family_id', familyId)
      .in('learner_profile_id', learnerIds)
      .not('classroom_id', 'is', null)
      .order('created_at', { ascending: true })
      .returns<
        Array<{
          classroom_id: string;
          learner_profile_id: string;
          status: 'active' | 'paused' | 'withdrawn';
        }>
      >(),
  ]);
  // One line per child and class; the newest enrollment says how it is billed.
  const lines = new Map<
    string,
    {
      classroomId: string;
      learnerId: string;
      status: AdminFamilyClassVM['billingStatus'];
    }
  >();
  for (const seat of ok(seats, message) ?? [])
    lines.set(`${seat.learning_space_id}:${seat.profile_id}`, {
      classroomId: seat.learning_space_id,
      learnerId: seat.profile_id,
      status: null,
    });
  for (const row of ok(enrollments, message) ?? [])
    lines.set(`${row.classroom_id}:${row.learner_profile_id}`, {
      classroomId: row.classroom_id,
      learnerId: row.learner_profile_id,
      status: row.status,
    });
  if (!lines.size) return [];
  const spaces =
    ok(
      await db
        .from('learning_spaces')
        .select('id, title, archived_at')
        .eq('org_id', orgId)
        .in('id', [...new Set([...lines.values()].map((line) => line.classroomId))])
        .is('deleted_at', null)
        .returns<Array<{ id: string; title: string; archived_at: string | null }>>(),
      message,
    ) ?? [];
  return [...lines.values()]
    .flatMap((line) => {
      const space = spaces.find((row) => row.id === line.classroomId);
      if (!space) return [];
      const learner = learners.find((row) => row.id === line.learnerId);
      return [
        {
          classroomId: space.id,
          title: space.title,
          learnerName: learner?.display_name?.trim() || 'Student',
          billingStatus: line.status,
          archived: Boolean(space.archived_at),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(a.archived) - Number(b.archived) ||
        a.title.localeCompare(b.title) ||
        a.learnerName.localeCompare(b.learnerName),
    );
}
