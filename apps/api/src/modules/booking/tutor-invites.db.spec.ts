/**
 * ADR-032 Phase 3 against a real Postgres with the Supabase migrations applied: a
 * tutor's own invitation link, from the academy turning invitations on to the
 * public page and staff turning the link off. Opt in with a disposable local
 * database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest tutor-invites.db
 *
 * Each test runs in one rolled-back transaction.
 */
import { randomUUID } from 'node:crypto';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { AuditService } from '@iconicedu/api/modules/audit/audit.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { TutorInvitesService } from './tutor-invites.service';

jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  ...jest.requireActual('@iconicedu/api/lib/auth/org-access'),
  loadOrgAccess: jest.fn(),
}));
const { loadOrgAccess } = jest.requireMock('@iconicedu/api/lib/auth/org-access') as {
  loadOrgAccess: jest.Mock;
};

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

describeDb('tutor invitation links (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function inRollback(
    run: (
      service: TutorInvitesService,
      tx: Tx,
      ids: ExistingClassroom & { tutorAuth: string },
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedExistingClassroom(tx, { firstLessonAt: new Date() });
          const tutorAuth = randomUUID();
          await tx.$executeRaw`insert into auth.users (id, email)
            values (${tutorAuth}::uuid, ${tutorAuth + '@example.invalid'})`;
          await tx.$executeRaw`update public.accounts set auth_user_id = ${tutorAuth}::uuid,
              status = 'active'
            where id = ${ids.tutorAccount}::uuid`;
          await tx.$executeRaw`update public.profiles set display_name = 'Tia'
            where id = ${ids.tutor}::uuid`;
          await tx.$executeRaw`insert into public.educator_profile_subjects
              (org_id, profile_id, subject)
            values (${ids.org}::uuid, ${ids.tutor}::uuid, 'algebra')`;
          const scoped = scopedClient(tx) as unknown as PrismaService;
          const service = new TutorInvitesService(scoped, new AuditService(scoped));
          await run(service, tx, { ...ids, tutorAuth });
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  const turnInvitations = (tx: Tx, ids: ExistingClassroom, enabled: boolean) =>
    // clock_timestamp: the test's one transaction would give every rule the same now().
    tx.$executeRaw`insert into public.tutor_option_rules
        (org_id, option, scope, enabled, created_by_account_id, effective_from, created_at)
      values (${ids.org}::uuid, 'invite_families', 'organization', ${enabled},
              ${ids.staff}::uuid, clock_timestamp(), clock_timestamp())`;

  it('is off until the academy turns it on', () =>
    inRollback(async (service, _tx, ids) => {
      await expect(service.mine(ids.tutorAuth, ids.org)).resolves.toEqual({
        allowed: false,
        link: null,
        familiesBooked: 0,
      });
      await expect(service.issue(ids.tutorAuth, ids.org)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }));

  it('issues one link at a time, shows it publicly, and turns it off', () =>
    inRollback(async (service, tx, ids) => {
      await turnInvitations(tx, ids, true);
      const first = await service.issue(ids.tutorAuth, ids.org);
      expect(first.allowed).toBe(true);
      expect(first.link!.code).toMatch(/^[A-Z2-9]{12}$/);
      await expect(
        service.landing(first.link!.code.toLowerCase()),
      ).resolves.toMatchObject({
        tutorName: 'Tia',
        subjects: ['Algebra'],
      });

      // A new link stops the old one at once.
      const second = await service.issue(ids.tutorAuth, ids.org);
      expect(second.link!.code).not.toBe(first.link!.code);
      await expect(service.landing(first.link!.code)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.landing(second.link!.code)).resolves.toBeTruthy();

      // Turning invitations off stops the link without revoking it.
      await turnInvitations(tx, ids, false);
      await expect(service.landing(second.link!.code)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      // The tutor can still turn their link off.
      await expect(service.revokeMine(ids.tutorAuth, ids.org)).resolves.toMatchObject({
        allowed: false,
        link: null,
      });

      const events = await tx.$queryRaw<Array<{ action: string }>>`
        select action from public.audit_events
         where org_id = ${ids.org}::uuid and action like 'tutor_link.%'
         order by action`;
      expect(events.map(({ action }) => action).sort()).toEqual([
        'tutor_link.issued',
        'tutor_link.issued',
        'tutor_link.revoked',
      ]);
    }));

  it('refuses people who aren’t tutors, and codes that aren’t tutor links', () =>
    inRollback(async (service, tx, ids) => {
      await turnInvitations(tx, ids, true);
      await expect(service.issue(ids.guardianAuth, ids.org)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      // A staff-issued code is typed in Book a class; it is never a public link.
      await tx.$executeRaw`insert into public.tutor_booking_codes
          (org_id, tutor_profile_id, code, created_by_account_id)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, 'STAFFCODE123', ${ids.staff}::uuid)`;
      await expect(service.landing('STAFFCODE123')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.landing('short')).rejects.toBeInstanceOf(NotFoundException);
    }));

  it('lets staff see a link with users.view and stop it with tutors.options', () =>
    inRollback(async (service, tx, ids) => {
      await turnInvitations(tx, ids, true);
      await service.issue(ids.tutorAuth, ids.org);

      loadOrgAccess.mockResolvedValue({
        accountId: ids.staff,
        permissions: ['users.view'],
      });
      await expect(service.forStaff('staff', ids.org, ids.tutor)).resolves.toMatchObject({
        canRevoke: false,
        link: expect.objectContaining({ code: expect.any(String) }),
      });
      await expect(
        service.revokeForStaff('staff', ids.org, ids.tutor),
      ).rejects.toBeInstanceOf(ForbiddenException);

      loadOrgAccess.mockResolvedValue({
        accountId: ids.staff,
        permissions: ['users.view', 'tutors.options'],
      });
      await expect(
        service.revokeForStaff('staff', ids.org, ids.tutor),
      ).resolves.toMatchObject({
        canRevoke: true,
        link: null,
      });

      loadOrgAccess.mockResolvedValue({ accountId: ids.staff, permissions: [] });
      await expect(service.forStaff('staff', ids.org, ids.tutor)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }));
});
