import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { inStaffListView } from '@iconicedu/shared-types';
import { resolveSupportMessageRecipients } from '@iconicedu/api/lib/support/support-notifications';
import { OrgGovernanceService } from '@iconicedu/api/modules/org-governance/org-governance.service';
import { OrgRolesService } from '@iconicedu/api/modules/org-roles/org-roles.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { StaffAssignmentsService } from './staff-assignments.service';
import { StaffCoverService } from './staff-cover.service';
import { StaffWorkService } from './staff-work.service';

const mockFlag = jest.fn(async () => true);
jest.mock('@iconicedu/api/lib/flags/posthog-openfeature', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/posthog-openfeature'),
  evaluateApiBooleanFlag: () => mockFlag(),
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;
const DAY = 86_400_000;
const day = (offset: number) =>
  new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

/** ADR-029 phase 4: holidays and leavers don't lose anything. */
describeLive('cover and handover (live)', () => {
  let world: LiveConversations, elsewhere: LiveConversations;
  let prisma: PrismaClient;
  let cover: StaffCoverService, work: StaffWorkService;
  let owner: Person, admin: Person, lead: Person, second: Person, stranger: Person;
  let mum: Person, dad: Person, child: Person, tutor: Person;
  let mumFamily: string, dadFamily: string;
  let classroom: { spaceId: string };
  let supportId: string;

  const ids = (...people: Person[]) => people.map((person) => person.profileId).sort();
  const must = async (action: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await action;
    if (error) throw new Error(error.message);
  };
  const assign = async (
    target: { familyId: string } | { learningSpaceId: string },
    leader: Person | null,
    team: Person[] = [],
  ) => {
    const service = new StaffAssignmentsService();
    const now = await service.list(owner.authUserId, { orgId: world.orgId, ...target });
    return service.save(owner.authUserId, {
      orgId: world.orgId,
      ...target,
      leadProfileId: leader?.profileId ?? null,
      teamProfileIds: team.map((person) => person.profileId),
      version: now.version,
    });
  };
  const say = async (from: Person, values = {}) => {
    const id = randomUUID();
    await must(
      world.service.from('messages').insert({
        id,
        org_id: world.orgId,
        channel_id: supportId,
        sender_profile_id: from.profileId,
        type: 'text',
        visibility_type: 'all',
        ...values,
      }),
    );
    return id;
  };
  const requestOf = async (messageId: string) => {
    const [link] = await world.rows('support_request_messages', {
      message_id: messageId,
    });
    return (await world.rows('support_requests', { id: link!.request_id }))[0]!;
  };
  const resolveAll = () =>
    must(
      world.service
        .from('support_requests')
        .update({ status: 'resolved', resolved_at: new Date().toISOString() })
        .eq('org_id', world.orgId)
        .neq('status', 'resolved'),
    );
  const toldOf = async (from: Person, messageId: string) =>
    (await resolveSupportMessageRecipients({
      supabase: world.service,
      orgId: world.orgId,
      messageId,
      senderProfileId: from.profileId,
    }))!.recipientIds.sort();
  const away = (who: Person, from = day(-1), to = day(1), by = who) =>
    cover.addAway(by.authUserId, {
      orgId: world.orgId,
      accountId: who.accountId,
      from,
      to,
    });
  const back = async (who: Person) => {
    const { away: periods } = await work.person(owner.authUserId, {
      orgId: world.orgId,
      accountId: who.accountId,
    });
    for (const period of periods) {
      await cover.removeAway(owner.authUserId, world.orgId, period.id);
    }
  };
  const preview = (who: Person, by = owner) =>
    cover.handover(by.authUserId, { orgId: world.orgId, accountId: who.accountId });
  const handOver = (
    from: Person,
    to: Person,
    what: { assignmentIds?: string[]; requestIds?: string[] },
    by = owner,
  ) =>
    cover.handOver(by.authUserId, {
      orgId: world.orgId,
      accountId: from.accountId,
      toProfileId: to.profileId,
      assignmentIds: [],
      requestIds: [],
      ...what,
    });
  const staffOf = async (target: { familyId: string } | { learningSpaceId: string }) =>
    (
      await new StaffAssignmentsService().list(owner.authUserId, {
        orgId: world.orgId,
        ...target,
      })
    ).staff.map((person) => [person.displayName, person.role]);

  beforeAll(async () => {
    world = new LiveConversations();
    elsewhere = new LiveConversations();
    await Promise.all([world.start(), elsewhere.start()]);
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    cover = new StaffCoverService(prisma as PrismaService);
    work = new StaffWorkService(prisma as PrismaService);
    [owner, admin, lead, second, mum, dad, child, tutor, stranger] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'admin', name: 'Ada' }),
      world.person('staff', { role: 'staff', name: 'Lee' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('guardian', { name: 'Dad' }),
      world.person('child', { name: 'Kit' }),
      world.person('educator', { name: 'Tess' }),
      elsewhere.person('staff', { role: 'owner', name: 'Far' }),
    ]);
    mumFamily = await world.family([mum], [child]);
    dadFamily = await world.family([dad], [await world.person('child')]);
    classroom = await world.classroom([child]);
    supportId = await world.channel([], { purpose: 'support' });
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
    await elsewhere?.stop();
  }, 60_000);
  beforeEach(async () => {
    mockFlag.mockResolvedValue(true);
    await resolveAll();
    await Promise.all([lead, second].map(back));
  });

  describe('while someone is away', () => {
    it('gives a new question to the team, then to everyone', async () => {
      await assign({ familyId: mumFamily }, lead, [second]);
      await away(lead);
      const first = await say(mum);
      expect((await requestOf(first)).assignee_profile_id).toBe(second.profileId);
      expect(await toldOf(mum, first)).toEqual(ids(second));

      await resolveAll();
      await away(second);
      const next = await say(mum);
      expect((await requestOf(next)).assignee_profile_id).toBeNull();
      expect(await toldOf(mum, next)).toEqual(ids(owner, lead, second));
    });

    it('tells the cover about a question the lead already owns, who keeps it', async () => {
      await assign({ familyId: mumFamily }, lead, [second]);
      const first = await say(mum);
      expect(await toldOf(mum, first)).toEqual(ids(lead, second));
      await say(lead, { thread_parent_id: first });
      const reply = await say(mum, { thread_parent_id: first });
      expect(await toldOf(mum, reply)).toEqual(ids(lead));
      await away(lead);
      expect(await toldOf(mum, reply)).toEqual(ids(second));
      expect((await requestOf(reply)).assignee_profile_id).toBe(lead.profileId);
    });

    it('doesn’t give a question asked again back to them', async () => {
      await assign({ familyId: mumFamily }, lead, [second]);
      const first = await say(mum);
      await resolveAll();
      await away(lead);
      const again = await say(mum, { thread_parent_id: first });
      const request = await requestOf(again);
      expect(request).toMatchObject({
        root_message_id: first,
        status: 'open',
        assignee_profile_id: second.profileId,
      });
    });

    it('shows until when, and still counts them as the lead', async () => {
      await assign({ familyId: mumFamily }, lead);
      await away(lead, day(-1), day(3));
      const staff = await new StaffAssignmentsService().list(owner.authUserId, {
        orgId: world.orgId,
        familyId: mumFamily,
      });
      expect(staff.staff[0]).toMatchObject({ active: true, awayUntil: day(3) });
      const { targets } = await work.summary(owner.authUserId, {
        orgId: world.orgId,
        kind: 'family',
      });
      const mine = targets.find((target) => target.targetId === mumFamily);
      expect(mine!.lead).toMatchObject({ awayUntil: day(3) });
      expect(inStaffListView(mine, 'needs-lead')).toBe(false);
    });

    it('changes nothing before it starts', async () => {
      await assign({ familyId: mumFamily }, lead);
      expect(await away(lead, day(2), day(5))).toEqual([
        { id: expect.any(String), from: day(2), to: day(5) },
      ]);
      expect((await requestOf(await say(mum))).assignee_profile_id).toBe(lead.profileId);
    });

    it('is set by the person, or by someone who assigns staff', async () => {
      await expect(away(lead, day(0), day(1), second)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      const [period] = await away(lead, day(0), day(1), admin);
      await expect(
        cover.removeAway(second.authUserId, world.orgId, period!.id),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        cover.removeAway(stranger.authUserId, elsewhere.orgId, period!.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(await cover.removeAway(lead.authUserId, world.orgId, period!.id)).toEqual(
        [],
      );
      await expect(away(mum, day(0), day(1))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(away(mum, day(0), day(1), owner)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(away(stranger, day(0), day(1), owner)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(away(lead, day(2), day(1))).rejects.toThrow('before the first');
      await expect(away(lead, day(-9), day(-4))).rejects.toThrow(
        'hasn’t passed'.replace('’', "'"),
      );
      await expect(away(lead, day(0), day(400))).rejects.toThrow('a year');
      await expect(away(lead, '2026-02-30', '2026-03-01')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('a handover', () => {
    it('shows what will move, then moves it all and tells the new person once', async () => {
      await assign({ familyId: mumFamily }, lead, [second]);
      await assign({ familyId: dadFamily }, admin, [lead]);
      await assign({ learningSpaceId: classroom.spaceId }, lead);
      const question = await requestOf(await say(mum));
      const fromTutor = await requestOf(await say(tutor));
      await must(
        world.service
          .from('support_requests')
          .update({ assignee_profile_id: lead.profileId })
          .eq('id', fromTutor.id),
      );

      const all = await preview(lead);
      expect(all.displayName).toBe('Lee');
      expect(all.families).toHaveLength(2);
      expect(all.classrooms).toEqual([
        expect.objectContaining({ name: 'Class', role: 'lead' }),
      ]);
      expect(all.requests).toEqual([
        { id: question.id, familyIds: [mumFamily], confidential: false },
        { id: fromTutor.id, familyIds: [], confidential: false },
      ]);

      const moved = await handOver(lead, second, {
        assignmentIds: [...all.families!, ...all.classrooms!].map(
          (item) => item.assignmentId,
        ),
        requestIds: all.requests.map((request) => request.id),
      });
      expect(moved).toEqual({ families: 2, classrooms: 1, requests: 2 });
      // Already on the first team, so now its lead only.
      expect(await staffOf({ familyId: mumFamily })).toEqual([['Sam', 'lead']]);
      expect(await staffOf({ familyId: dadFamily })).toEqual([
        ['Ada', 'lead'],
        ['Sam', 'team'],
      ]);
      expect(await staffOf({ learningSpaceId: classroom.spaceId })).toEqual([
        ['Sam', 'lead'],
      ]);
      for (const { id } of all.requests) {
        const [row] = await world.rows('support_requests', { id });
        expect(row!.assignee_profile_id).toBe(second.profileId);
      }
      expect(await preview(lead)).toMatchObject({
        families: [],
        classrooms: [],
        requests: [],
      });
      const notices = (
        await world.rows('activity_events', {
          org_id: world.orgId,
          event_type: 'staff.assignment.added',
        })
      ).filter((row) => (row.payload as { handover?: unknown }).handover);
      expect(notices.map((row) => row.scope)).toEqual([
        expect.objectContaining({ userId: second.profileId }),
      ]);
      const audit = await new OrgGovernanceService().listAuditEvents(
        owner.authUserId,
        world.orgId,
      );
      expect(audit.events.map((event) => event.summary)).toContain(
        'Handed over the work of Lee to Sam',
      );
    });

    it('moves nothing when any part has changed', async () => {
      await assign({ familyId: mumFamily }, lead);
      const { families } = await preview(lead);
      const { id } = await requestOf(await say(mum));
      const assignmentIds = families!.map((item) => item.assignmentId);
      await resolveAll();
      await expect(
        handOver(lead, second, { assignmentIds, requestIds: [String(id)] }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await staffOf({ familyId: mumFamily })).toEqual([['Lee', 'lead']]);
      await assign({ familyId: mumFamily }, second);
      await expect(handOver(lead, second, { assignmentIds })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('is refused to and from the wrong people', async () => {
      await assign({ familyId: mumFamily }, lead);
      const assignmentIds = (await preview(lead)).families!.map(
        (item) => item.assignmentId,
      );
      const { id } = await requestOf(await say(mum));
      await expect(preview(lead, second)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        handOver(lead, second, { assignmentIds }, second),
      ).rejects.toBeInstanceOf(ForbiddenException);
      for (const to of [mum, stranger]) {
        await expect(handOver(lead, to, { assignmentIds })).rejects.toThrow(
          'Only active',
        );
      }
      await expect(handOver(lead, lead, { assignmentIds })).rejects.toThrow(
        'someone else',
      );
      await expect(handOver(lead, second, {})).rejects.toThrow('Choose something');
      // By default an admin can lead a family but not answer its questions.
      await expect(
        handOver(lead, admin, { assignmentIds, requestIds: [String(id)] }),
      ).rejects.toThrow("can't answer support questions");
      expect(await staffOf({ familyId: mumFamily })).toEqual([['Lee', 'lead']]);
    });

    it('never tells someone about a confidential request they can’t handle', async () => {
      const { id } = await requestOf(await say(mum, { is_confidential: true }));
      await must(
        world.service
          .from('support_requests')
          .update({ assignee_profile_id: owner.profileId })
          .eq('id', id),
      );
      expect((await preview(owner)).requests).toEqual([
        expect.objectContaining({ id, confidential: true }),
      ]);
      expect((await preview(owner, admin)).requests).toEqual([]);
      await expect(
        handOver(owner, second, { requestIds: [String(id)] }, admin),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(handOver(owner, second, { requestIds: [String(id)] })).rejects.toThrow(
        "can't handle confidential requests",
      );
    });
  });

  describe('when someone leaves', () => {
    const leaver = async (writes = true) => {
      const person = await world.person('staff', { role: 'staff', name: 'Gail' });
      await assign({ familyId: mumFamily }, person, [second]);
      await assign({ familyId: dadFamily }, person);
      const covered = await say(mum);
      const uncovered = await say(dad);
      if (writes) await say(person, { thread_parent_id: uncovered });
      for (const message of [covered, uncovered]) {
        expect((await requestOf(message)).assignee_profile_id).toBe(person.profileId);
      }
      return { person, covered, uncovered };
    };
    const needsLead = async (familyId: string) => {
      const { targets } = await work.summary(owner.authUserId, {
        orgId: world.orgId,
        kind: 'family',
      });
      return inStaffListView(
        targets.find((target) => target.targetId === familyId),
        'needs-lead',
      );
    };

    it.each<[string, (person: Person) => Promise<unknown>, boolean?]>([
      [
        'losing their last staff role',
        (person: Person) =>
          new OrgRolesService().removeRole(
            owner.authUserId,
            world.orgId,
            person.accountId,
            'staff',
          ),
      ],
      [
        'deleting their own account',
        (person: Person) =>
          must(
            world.service
              .from('accounts')
              .update({ status: 'deleted', deleted_at: new Date().toISOString() })
              .eq('id', person.accountId),
          ),
      ],
      [
        // Someone whose messages are kept can't be deleted, so this one wrote none.
        'being deleted by an admin',
        (person: Person) =>
          must(world.service.from('profiles').delete().eq('id', person.profileId)),
        false,
      ],
    ])('%s leaves nothing with them', async (_case, leave, writes = true) => {
      const { person, covered, uncovered } = await leaver(writes);
      await leave(person);
      expect(await needsLead(mumFamily)).toBe(true);
      expect(await needsLead(dadFamily)).toBe(true);
      expect(await staffOf({ familyId: dadFamily })).toEqual([]);
      // The team has the first; nobody has the second, so everyone hears what comes next.
      expect((await requestOf(covered)).assignee_profile_id).toBe(second.profileId);
      expect((await requestOf(uncovered)).assignee_profile_id).toBeNull();
      const more = await say(dad, { thread_parent_id: uncovered });
      // One never answered reminds everyone after 24 hours instead.
      expect(await toldOf(dad, more)).toEqual(writes ? ids(owner, lead, second) : []);
    });

    it('a suspension only skips them, as it can end', async () => {
      const { person, uncovered } = await leaver();
      const setStatus = (status: string) =>
        must(
          world.service.from('accounts').update({ status }).eq('id', person.accountId),
        );
      await setStatus('suspended');
      expect(await needsLead(dadFamily)).toBe(true);
      expect(await staffOf({ familyId: dadFamily })).toEqual([['Gail', 'lead']]);
      const more = await say(dad, { thread_parent_id: uncovered });
      expect(await toldOf(dad, more)).toEqual(ids(owner, lead, second));
      await setStatus('active');
      expect(await needsLead(dadFamily)).toBe(false);
      expect(await toldOf(dad, more)).toEqual(ids(person));
    });

    it('keeps someone who only changes role', async () => {
      const { person } = await leaver();
      const roles = new OrgRolesService();
      await roles.assignRole(owner.authUserId, world.orgId, person.accountId, 'admin');
      await roles.removeRole(owner.authUserId, world.orgId, person.accountId, 'staff');
      expect(await staffOf({ familyId: dadFamily })).toEqual([['Gail', 'lead']]);
    });
  });
});
