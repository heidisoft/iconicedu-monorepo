import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { FamilyContactRule } from '@iconicedu/shared-types';
import { mayStartDirectMessage } from '@iconicedu/api/modules/channels/channels.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { FamilyContactsService } from './family-contacts.service';
import { StaffAssignmentsService } from './staff-assignments.service';
import { StaffCoverService } from './staff-cover.service';

const mockFlag = jest.fn(async () => true);
jest.mock('@iconicedu/api/lib/flags/posthog-openfeature', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/posthog-openfeature'),
  evaluateApiBooleanFlag: () => mockFlag(),
}));

const describeLive = liveTestsEnabled ? describe : describe.skip;
type Target = { familyId: string } | { learningSpaceId: string };
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** ADR-029 phase 5: a parent knows who to ask, as openly as the academy chooses. */
describeLive('families see their contact (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let contacts: FamilyContactsService, cover: StaffCoverService;
  const assignments = new StaffAssignmentsService();
  let owner: Person, lee: Person, sam: Person, tess: Person;
  let mum: Person, dad: Person, child: Person;
  let mumFamily: string, dadFamily: string, spaceId: string, supportId: string;

  const assign = async (target: Target, lead: Person, team: Person[] = []) => {
    const { version } = await assignments.list(owner.authUserId, {
      orgId: world.orgId,
      ...target,
    });
    return assignments.save(owner.authUserId, {
      orgId: world.orgId,
      ...target,
      leadProfileId: lead.profileId,
      teamProfileIds: team.map(({ profileId }) => profileId),
      version,
    });
  };
  const rule = (target: Target, value: unknown, by = owner) =>
    contacts.setRule(by.authUserId, { orgId: world.orgId, ...target, rule: value });
  const organizationRule = async (familyContact: FamilyContactRule) => {
    const { error } = await world.service
      .from('org_member_policies')
      .upsert({ org_id: world.orgId, policies: { messaging: { familyContact } } });
    if (error) throw new Error(error.message);
  };
  const seenBy = async (person: Person) =>
    (await contacts.mine(person.authUserId, world.orgId)).contacts.map(
      ({ displayName, messaging }) => `${displayName}: ${messaging}`,
    );
  const mayMessage = (from: Person, to: Person, toKind = 'staff') =>
    mayStartDirectMessage(
      world.service as never,
      world.orgId,
      { id: from.profileId, account_id: from.accountId, kind: 'guardian' },
      { id: to.profileId, account_id: to.accountId, kind: toKind },
    );
  const told = async () =>
    (await world.rows('activity_events', { event_type: 'staff.contact.changed' }))
      .filter((row) => row.org_id === world.orgId)
      .map((row) => (row.payload as { contactName: string }).contactName)
      .sort();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    contacts = new FamilyContactsService(prisma as PrismaService, new MessagesService());
    cover = new StaffCoverService(prisma as PrismaService);
    [owner, lee, sam, tess, mum, dad, child] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Olive' }),
      world.person('staff', { role: 'staff', name: 'Lee' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('educator', { role: 'staff', name: 'Tess' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('guardian', { name: 'Dad' }),
      world.person('child', { name: 'Kit' }),
    ]);
    mumFamily = await world.family([mum], [child]);
    dadFamily = await world.family([dad], [child]);
    ({ spaceId } = await world.classroom([child]));
    supportId = await world.channel([], {
      topic: 'Support',
      visibility: 'public',
      purpose: 'support',
      posting_policy_kind: 'everyone',
    });
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('shows the contact through support until the academy chooses Nothing', async () => {
    await assign({ familyId: mumFamily }, lee, [sam]);
    expect(await seenBy(mum)).toEqual(['Lee: support']);
    expect(await told()).toEqual(['Lee']);
    expect(await mayMessage(mum, lee)).toBe(false);
    await organizationRule('hidden');
    expect(await seenBy(mum)).toEqual([]);
  });

  it('shows separated parents only their own contact, through support', async () => {
    await organizationRule('support');
    await assign({ familyId: dadFamily }, sam);
    expect(await seenBy(mum)).toEqual(['Lee: support']);
    expect(await seenBy(dad)).toEqual(['Sam: support']);
    expect(await seenBy(lee)).toEqual([]);
    expect(await mayMessage(mum, lee)).toBe(false);
    expect(await told()).toEqual(['Lee', 'Sam']);
  });

  it('sends a parent’s question to support, owned by their family’s lead', async () => {
    const asked = await contacts.ask(mum.authUserId, mum.token, {
      orgId: world.orgId,
      content: '  When is the next parents’ evening?  ',
    });
    expect(asked.channelId).toBe(supportId);
    const [request] = await world.rows('support_requests', {
      root_message_id: asked.messageId,
    });
    expect(request).toMatchObject({
      requester_profile_id: mum.profileId,
      assignee_profile_id: lee.profileId,
    });
    await expect(
      contacts.ask(lee.authUserId, lee.token, { orgId: world.orgId, content: 'Hi' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      contacts.ask(mum.authUserId, mum.token, { orgId: world.orgId, content: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('opens direct messages for one family alone', async () => {
    await rule({ familyId: mumFamily }, 'direct');
    expect(await seenBy(mum)).toEqual(['Lee: direct']);
    expect(await mayMessage(mum, lee)).toBe(true);
    expect(await mayMessage(mum, sam)).toBe(false);
    expect(await mayMessage(dad, sam)).toBe(false);
  });

  it('sends messages to support while the contact is away, naming who covers', async () => {
    const [period] = await cover.addAway(lee.authUserId, {
      orgId: world.orgId,
      from: day(-1),
      to: day(2),
    });
    const { contacts: seen } = await contacts.mine(mum.authUserId, world.orgId);
    expect(seen).toMatchObject([
      { messaging: 'support', awayUntil: day(2), coverName: 'Sam' },
    ]);
    expect(await mayMessage(mum, lee)).toBe(false);
    await cover.removeAway(lee.authUserId, world.orgId, period!.id);
    expect(await mayMessage(mum, lee)).toBe(true);
  });

  it('lets a classroom differ, with the stricter choice winning', async () => {
    await assign({ learningSpaceId: spaceId }, owner);
    await rule({ learningSpaceId: spaceId }, 'direct');
    // Dad's family has no rule of its own; Mum's is as open.
    expect(await seenBy(dad)).toEqual(['Sam: support', 'Olive: direct']);
    await rule({ familyId: mumFamily }, 'support');
    expect(await seenBy(mum)).toEqual(['Lee: support', 'Olive: support']);
    await rule({ learningSpaceId: spaceId }, 'hidden');
    expect(await seenBy(mum)).toEqual(['Lee: support']);
    await rule({ familyId: mumFamily }, null);
    await rule({ learningSpaceId: spaceId }, null);
    expect(await seenBy(mum)).toEqual(['Lee: support', 'Olive: support']);
  });

  it('never opens direct messages with a tutor outside their classes', async () => {
    await assign({ familyId: dadFamily }, tess);
    await rule({ familyId: dadFamily }, 'direct');
    expect(await seenBy(dad)).toContain('Tess: support');
    expect(await mayMessage(dad, tess, 'educator')).toBe(false);
  });

  it('tells parents once when a handover changes their contact', async () => {
    const before = (await told()).filter((name) => name === 'Sam').length;
    const { families } = await cover.handover(owner.authUserId, {
      orgId: world.orgId,
      accountId: lee.accountId,
    });
    await cover.handOver(owner.authUserId, {
      orgId: world.orgId,
      accountId: lee.accountId,
      toProfileId: sam.profileId,
      assignmentIds: families!.map(({ assignmentId }) => assignmentId),
      requestIds: [],
    });
    expect(await seenBy(mum)).toContain('Sam: support');
    expect((await told()).filter((name) => name === 'Sam')).toHaveLength(before + 1);
  });

  it('is changed only by people who assign staff, and is recorded', async () => {
    const target = { familyId: mumFamily };
    await expect(rule(target, 'direct', sam)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(rule(target, 'open')).rejects.toBeInstanceOf(BadRequestException);
    await expect(rule(target, undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(rule({ familyId: spaceId }, 'direct')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await rule(target, 'hidden');
    expect(
      await assignments.list(owner.authUserId, { orgId: world.orgId, ...target }),
    ).toMatchObject({ contactRule: 'hidden', organizationContactRule: 'support' });
    const events = await world.rows('audit_events', {
      org_id: world.orgId,
      action: 'family_contact.updated',
      target_id: mumFamily,
    });
    expect(events.map(({ details }) => details)).toContainEqual({
      name: 'Family',
      before: null,
      after: 'hidden',
    });
    mockFlag.mockResolvedValueOnce(false);
    await expect(contacts.mine(mum.authUserId, world.orgId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
