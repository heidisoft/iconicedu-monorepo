import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { requireTutorOption } from '@iconicedu/api/lib/tutor-options/tutor-options';
import { AuditService } from '@iconicedu/api/modules/audit/audit.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { TutorOptionsService } from './tutor-options.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

describeLive('tutor options (live)', () => {
  let world: LiveConversations, elsewhere: LiveConversations;
  let prisma: PrismaClient;
  let service: TutorOptionsService;
  let admin: Person, staff: Person, tutor: Person, other: Person, far: Person;
  const maths = randomUUID();
  const art = randomUUID();
  const farSubject = randomUUID();

  beforeAll(async () => {
    world = new LiveConversations();
    elsewhere = new LiveConversations();
    await Promise.all([world.start(), elsewhere.start()]);
    [admin, staff, tutor, other, far] = await Promise.all([
      world.person('staff', { role: 'admin', name: 'Ada' }),
      world.person('staff', { role: 'staff', name: 'Sam' }),
      world.person('educator', { name: 'Tia' }),
      world.person('educator', { name: 'Theo' }),
      elsewhere.person('educator', { name: 'Faye' }),
    ]);
    for (const [place, person] of [
      [world, tutor],
      [world, other],
      [elsewhere, far],
    ] as const) {
      const { error } = await place.service
        .from('educator_profiles')
        .insert({ profile_id: person.profileId, org_id: place.orgId });
      if (error) throw new Error(error.message);
    }
    for (const [place, id, name] of [
      [world, maths, 'Maths'],
      [world, art, 'Art'],
      [elsewhere, farSubject, 'Maths'],
    ] as const) {
      const { error } = await place.service.from('org_subject_catalog').insert({
        id,
        org_id: place.orgId,
        subject: name,
        subject_key: `${name.toLowerCase()}-${id.slice(0, 6)}`,
      });
      if (error) throw new Error(error.message);
    }
    const { error } = await world.service.from('educator_profile_subjects').insert({
      org_id: world.orgId,
      profile_id: tutor.profileId,
      subject: 'maths',
    });
    if (error) throw new Error(error.message);
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    service = new TutorOptionsService(
      prisma as unknown as PrismaService,
      new AuditService(prisma as unknown as PrismaService),
    );
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
    await elsewhere?.stop();
  }, 60_000);

  const set = (who: Person, input: Record<string, unknown>) =>
    service.setRule(who.authUserId, {
      orgId: world.orgId,
      option: 'move_lessons',
      scope: 'organization',
      enabled: false,
      ...input,
    } as never);
  const tutorView = () =>
    service.getTutor(admin.authUserId, world.orgId, tutor.profileId);

  it('starts with the standard setting: tutors may move and cancel', async () => {
    const view = await tutorView();
    expect(view.subjects.map(({ name }) => name)).toEqual(['Maths']);
    expect(view.overall).toEqual([
      { option: 'move_lessons', enabled: true, source: { kind: 'default' } },
      { option: 'cancel_lessons', enabled: true, source: { kind: 'default' } },
      { option: 'invite_families', enabled: false, source: { kind: 'default' } },
      { option: 'extra_lessons', enabled: false, source: { kind: 'default' } },
      { option: 'offer_classes', enabled: false, source: { kind: 'default' } },
    ]);
    expect(view.canEdit).toBe(true);
  });

  it('lets staff look but not change, and nobody else look', async () => {
    await expect(service.getOrg(staff.authUserId, world.orgId)).resolves.toMatchObject({
      canEdit: false,
    });
    await expect(set(staff, {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getOrg(tutor.authUserId, world.orgId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.getOrg(far.authUserId, world.orgId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('refuses scopes without their ids, and ids from another academy', async () => {
    await expect(set(admin, { scope: 'subject' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      set(admin, { scope: 'organization', subjectId: maths }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      set(admin, { scope: 'tutor', tutorProfileId: far.profileId }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      set(admin, { scope: 'subject', subjectId: farSubject }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      set(admin, { option: 'invite_families', scope: 'subject', subjectId: maths }),
    ).rejects.toThrow(
      'Invite families is set for the academy or a tutor, not a subject.',
    );
    await expect(set(admin, { option: 'hire_tutors' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('applies the narrowest rule, records each change, and clears back to the wider one', async () => {
    await set(admin, { scope: 'subject', subjectId: maths, enabled: false });
    await set(admin, { scope: 'tutor', tutorProfileId: tutor.profileId, enabled: true });
    let view = await tutorView();
    expect(view.bySubject[0]!.values[0]).toEqual({
      option: 'move_lessons',
      enabled: true,
      source: { kind: 'rule', scope: 'tutor', subjectId: null },
    });

    await set(admin, {
      scope: 'tutor_subject',
      subjectId: maths,
      tutorProfileId: tutor.profileId,
      enabled: false,
    });
    const target = { tutorProfileId: tutor.profileId, subjectId: maths };
    await expect(
      requireTutorOption(prisma, world.orgId, target, 'move_lessons'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // Only moving: cancelling is untouched, and so is the other tutor.
    await expect(
      requireTutorOption(prisma, world.orgId, target, 'cancel_lessons'),
    ).resolves.toBeUndefined();
    await expect(
      requireTutorOption(
        prisma,
        world.orgId,
        { tutorProfileId: other.profileId, subjectId: art },
        'move_lessons',
      ),
    ).resolves.toBeUndefined();

    await set(admin, {
      scope: 'tutor_subject',
      subjectId: maths,
      tutorProfileId: tutor.profileId,
      enabled: null,
    });
    view = await tutorView();
    expect(view.bySubject[0]!.values[0]!.source).toEqual({
      kind: 'rule',
      scope: 'tutor',
      subjectId: null,
    });
    expect(view.rules.map(({ scope }) => scope).sort()).toEqual(['subject', 'tutor']);

    const events = await world.rows('audit_events', {
      org_id: world.orgId,
      action: 'tutor_options.updated',
    });
    expect(events).toHaveLength(4);
    const cleared = events.find(
      (event) => (event.after_values as { enabled: unknown }).enabled === null,
    )!;
    expect(cleared).toMatchObject({
      actor_account_id: admin.accountId,
      target_type: 'tutor',
      subject_account_ids: [tutor.accountId],
      before_values: { enabled: false },
    });
  });

  it('shows the academy and subject rules on the settings page only', async () => {
    const view = await service.getOrg(admin.authUserId, world.orgId);
    expect(view.subjects.map(({ name }) => name).sort()).toEqual(['Art', 'Maths']);
    expect(view.rules.map(({ scope }) => scope)).toEqual(['subject']);
  });

  it('saves extra-lesson settings without touching the switch, and checks them', async () => {
    const extra = (input: Record<string, unknown>) =>
      service.setRule(admin.authUserId, {
        orgId: world.orgId,
        option: 'extra_lessons',
        scope: 'organization',
        ...input,
      } as never);
    await extra({ enabled: true });
    await extra({ settings: { weeklyLimit: 2, staffApproval: true } });
    const view = await service.getOrg(admin.authUserId, world.orgId);
    expect(view.extraLessons).toEqual({
      weeklyLimit: 2,
      lookAheadDays: 60,
      staffApproval: true,
      payAfterUpfront: false,
    });
    // Still on: the settings saved alone kept the switch.
    expect(view.rules.find((rule) => rule.option === 'extra_lessons')).toMatchObject({
      enabled: true,
      scope: 'organization',
    });
    // Turning it off keeps the settings.
    await extra({ enabled: false });
    await expect(service.getOrg(admin.authUserId, world.orgId)).resolves.toMatchObject({
      extraLessons: { weeklyLimit: 2, staffApproval: true },
    });
    await expect(extra({ settings: { weeklyLimit: 50 } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(extra({})).rejects.toBeInstanceOf(BadRequestException);
    await expect(set(admin, { settings: { weeklyLimit: 2 } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('saves new class offer settings, and only its own', async () => {
    const offers = (input: Record<string, unknown>) =>
      service.setRule(admin.authUserId, {
        orgId: world.orgId,
        option: 'offer_classes',
        scope: 'organization',
        ...input,
      } as never);
    await expect(service.getOrg(admin.authUserId, world.orgId)).resolves.toMatchObject({
      offerClasses: { staffApproval: false },
    });
    await offers({ enabled: true, settings: { staffApproval: true } });
    await expect(service.getOrg(admin.authUserId, world.orgId)).resolves.toMatchObject({
      offerClasses: { staffApproval: true },
    });
    await expect(offers({ settings: { weeklyLimit: 2 } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
