import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Client } from 'pg';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { recordBillingAudit } from './billing-audit';
import { AuditService } from './audit.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** ADR-031: one audit log, shown to admins, to staff on a record, and to everyone. */
describeLive('audit log (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let audit: AuditService;
  let owner: Person, admin: Person, staff: Person;
  let parent: Person, child: Person, otherParent: Person;
  let familyId: string;
  const billingAccountId = randomUUID();

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    audit = new AuditService(prisma as unknown as PrismaService);
    [owner, admin, staff, parent, child, otherParent] = await Promise.all([
      world.person('staff', { role: 'owner', name: 'Oak' }),
      world.person('staff', { role: 'admin', name: 'Ada' }),
      world.person('staff', { role: 'staff', name: 'Sid' }),
      world.person('guardian', { name: 'Pat' }),
      world.person('child', { name: 'Kit' }),
      world.person('guardian', { name: 'Olu' }),
    ]);
    familyId = await world.family([parent], [child]);

    await audit.record({
      orgId: world.orgId,
      action: 'role.assigned',
      actorAccountId: owner.accountId,
      targetType: 'account',
      targetId: parent.accountId,
      details: { roleKey: 'staff' },
    });
    await audit.record({
      orgId: world.orgId,
      action: 'conversation.audited',
      actorAccountId: staff.accountId,
      targetType: 'channel',
      targetId: randomUUID(),
      subjectAccountIds: [parent.accountId],
      details: { reason: 'Concern raised' },
    });
    // A billing change, recorded the way billing code records it.
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query(
        `insert into public.family_billing_accounts (id, org_id, family_id, currency)
         values ($1, $2, $3, 'USD')`,
        [billingAccountId, world.orgId, familyId],
      );
      await recordBillingAudit(prisma, {
        orgId: world.orgId,
        actorKind: 'staff',
        actorId: owner.accountId,
        action: 'payment_method_removed',
        targetId: billingAccountId,
        reason: 'Card expired',
        requestSource: 'billing-api',
        beforeValues: { brand: 'visa' },
        afterValues: {},
      });
    } finally {
      await db.end();
    }
  }, 60_000);

  afterAll(async () => {
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      // audit_events is append-only and outlives the organization.
      await db.query('begin');
      await db.query('set local session_replication_role = replica');
      await db.query('delete from public.family_billing_accounts where org_id = $1', [
        world.orgId,
      ]);
      await db.query('commit');
    } finally {
      await db.end();
    }
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  const actions = (page: { events: Array<{ action: string }> }) =>
    page.events.map((event) => event.action);

  it('shows the whole organization to people with the audit permission', async () => {
    const page = await audit.listOrg(owner.authUserId, world.orgId, {});
    expect(actions(page)).toEqual(
      expect.arrayContaining([
        'role.assigned',
        'conversation.audited',
        'billing.payment_method_removed',
      ]),
    );
  });

  it('leaves billing out for admins without billing permissions', async () => {
    const page = await audit.listOrg(admin.authUserId, world.orgId, {});
    expect(actions(page)).toContain('conversation.audited');
    expect(actions(page)).not.toContain('billing.payment_method_removed');
    await expect(
      audit.listOrg(admin.authUserId, world.orgId, { category: 'billing' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses the organization log to members', async () => {
    await expect(
      audit.listOrg(parent.authUserId, world.orgId, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('shows a parent what was done to them and their family, never a safeguarding review', async () => {
    const page = await audit.listMine(parent.authUserId, world.orgId, {});
    expect(actions(page)).toEqual(
      expect.arrayContaining(['role.assigned', 'billing.payment_method_removed']),
    );
    expect(actions(page)).not.toContain('conversation.audited');
    const billing = page.events.find(
      (event) => event.action === 'billing.payment_method_removed',
    );
    expect(billing).toMatchObject({ reason: 'Card expired', actorName: 'Oak' });
  });

  it('shows another family none of it', async () => {
    const page = await audit.listMine(otherParent.authUserId, world.orgId, {});
    expect(actions(page)).not.toContain('billing.payment_method_removed');
    expect(actions(page)).not.toContain('role.assigned');
  });

  it('shows the auditor their own review', async () => {
    const page = await audit.listMine(staff.authUserId, world.orgId, {});
    expect(
      page.events.find((event) => event.action === 'conversation.audited'),
    ).toMatchObject({ actorName: 'You' });
  });

  it('gives a person record its history, within the reader permissions', async () => {
    const forOwner = await audit.listHistory(
      owner.authUserId,
      world.orgId,
      'account',
      parent.accountId,
      {},
    );
    expect(actions(forOwner)).toEqual(
      expect.arrayContaining(['role.assigned', 'billing.payment_method_removed']),
    );
    expect(actions(forOwner)).not.toContain('conversation.audited');

    const forStaff = await audit.listHistory(
      staff.authUserId,
      world.orgId,
      'account',
      parent.accountId,
      {},
    );
    expect(actions(forStaff)).not.toContain('billing.payment_method_removed');
    expect(actions(forStaff)).not.toContain('role.assigned');
  });

  it('records nothing when the change rolls back', async () => {
    const marker = randomUUID();
    await expect(
      prisma.$transaction(async (tx) => {
        await audit.record(
          {
            orgId: world.orgId,
            action: 'custom_role.created',
            actorAccountId: owner.accountId,
            targetType: 'custom_role',
            targetId: marker,
          },
          tx,
        );
        throw new Error('change failed');
      }),
    ).rejects.toThrow('change failed');
    expect(await world.rows('audit_events', { target_id: marker })).toEqual([]);
  });

  it('lets the owner keep the log longer, and records it', async () => {
    expect(await audit.getRetention(owner.authUserId, world.orgId)).toMatchObject({
      keepYears: null,
      canEdit: true,
    });
    await expect(
      audit.setRetention(owner.authUserId, world.orgId, 5),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      audit.setRetention(parent.authUserId, world.orgId, 10),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(await audit.setRetention(owner.authUserId, world.orgId, 10)).toMatchObject({
      keepYears: 10,
    });
    // Saving the same choice again records nothing more.
    await audit.setRetention(owner.authUserId, world.orgId, 10);
    const changes = await world.rows('audit_events', {
      org_id: world.orgId,
      action: 'audit.retention_changed',
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      before_values: { keepYears: null },
      after_values: { keepYears: 10 },
    });
    await audit.setRetention(owner.authUserId, world.orgId, null);
    expect(
      (await audit.getRetention(owner.authUserId, world.orgId)).keepYears,
    ).toBeNull();
  });

  it("lists a person's own sign-ins from Supabase Auth, and nobody else's", async () => {
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const entry = (actor: string, action: string, ip: string) =>
      db.query(
        `insert into auth.audit_log_entries (id, payload, created_at, ip_address)
         values ($1, $2, now(), $3)`,
        [
          randomUUID(),
          JSON.stringify({ action, actor_id: actor, traits: { provider: 'email' } }),
          ip,
        ],
      );
    try {
      await entry(parent.authUserId, 'login', '203.0.113.7');
      await entry(parent.authUserId, 'token_refreshed', '203.0.113.8');
      await entry(otherParent.authUserId, 'login', '198.51.100.9');
    } finally {
      await db.end();
    }
    const mine = await audit.listMySignIns(parent.authUserId, world.orgId);
    expect(mine.available).toBe(true);
    expect(mine.events).toContainEqual(
      expect.objectContaining({
        kind: 'signed_in',
        summary: 'Signed in with email',
        ipAddress: '203.0.113.7',
      }),
    );
    // Token refreshes are noise; another person's sign-ins are theirs.
    const addresses = mine.events.map((event) => event.ipAddress);
    expect(addresses).not.toContain('203.0.113.8');
    expect(addresses).not.toContain('198.51.100.9');
    await expect(
      audit.listMySignIns(parent.authUserId, randomUUID()),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
