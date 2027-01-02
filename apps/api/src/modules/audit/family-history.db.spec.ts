/**
 * A family's History on Postgres (ADR-042 §8):
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest family-history.db
 *
 * Runs in one transaction that is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { AuditService } from './audit.service';

const ORG = randomUUID();
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  loadOrgAccess: jest.fn(async () => ({
    accountId: '00000000-0000-4000-8000-000000000001',
    permissions: ['users.view'],
  })),
}));

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;
class Rollback extends Error {}

describeDb('a family’s history (database)', () => {
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  it('covers its people, without contact details or a second copy of staff edits', async () => {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const [family, mum, kid, stranger, kidProfile, grade] = Array.from(
            { length: 6 },
            () => randomUUID(),
          );
          await tx.$executeRaw`insert into public.orgs (id, name, slug)
            values (${ORG}::uuid, 'History spec', ${`history-${ORG}`})`;
          await tx.$executeRaw`insert into public.families (id, org_id, display_name)
            values (${family}::uuid, ${ORG}::uuid, 'Rivera')`;
          await tx.$executeRaw`insert into public.accounts (id, org_id) values
            (${mum}::uuid, ${ORG}::uuid), (${kid}::uuid, ${ORG}::uuid), (${stranger}::uuid, ${ORG}::uuid)`;
          await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name) values
            (gen_random_uuid(), ${ORG}::uuid, ${mum}::uuid, 'guardian', 'Ana'),
            (${kidProfile}::uuid, ${ORG}::uuid, ${kid}::uuid, 'child', 'Maya'),
            (gen_random_uuid(), ${ORG}::uuid, ${stranger}::uuid, 'guardian', 'Someone else')`;
          await tx.$executeRaw`insert into public.child_profiles (profile_id, org_id)
            values (${kidProfile}::uuid, ${ORG}::uuid)`;
          await tx.$executeRaw`insert into public.child_profile_grade_level (id, org_id, profile_id, grade_id)
            values (${grade}::uuid, ${ORG}::uuid, ${kidProfile}::uuid, 'grade_3')`;
          await tx.$executeRaw`insert into public.family_links
              (org_id, family_id, guardian_account_id, child_account_id, relation)
            values (${ORG}::uuid, ${family}::uuid, ${mum}::uuid, ${kid}::uuid, 'guardian')`;
          // Only what is added below matters, not what the inserts above recorded.
          await tx.$executeRaw`set local session_replication_role = replica`;
          await tx.$executeRaw`delete from public.audit_events where org_id = ${ORG}::uuid`;
          await tx.$executeRaw`set local session_replication_role = origin`;

          const event = (
            action: string,
            type: string,
            target: string,
            input: { subject?: string; at?: string; actor?: string; marker: string },
          ) => tx.$executeRaw`insert into public.audit_events
              (org_id, action, target_type, target_id, subject_account_ids, actor_account_id,
               occurred_at, details, source)
            values (${ORG}::uuid, ${action}, ${type}, ${target},
              ${input.subject ? [input.subject] : []}::uuid[], ${input.actor ?? null}::uuid,
              ${input.at ?? '2026-12-01T10:00:00Z'}::timestamptz,
              jsonb_build_object('marker', ${input.marker}::text), 'api')`;
          const profile = 'profile.updated';
          await event('family.renamed', 'family', family!, { marker: 'renamed' });
          await event(profile, 'profiles', randomUUID(), {
            subject: mum,
            marker: 'guardian profile',
          });
          await event(profile, 'child_profiles', kidProfile!, {
            marker: 'child details',
          });
          await event(profile, 'child_profile_grade_level', grade!, { marker: 'grade' });
          await event(profile, 'accounts', mum!, { subject: mum, marker: 'email' });
          await event(profile, 'family_links', randomUUID(), {
            subject: mum,
            marker: 'link row',
          });
          await event(profile, 'profiles', randomUUID(), {
            subject: stranger,
            marker: 'stranger',
          });
          // Staff edit on the family page, which the database also records.
          await event(profile, 'profiles', randomUUID(), {
            subject: mum,
            at: '2026-12-02T10:00:00Z',
            marker: 'copy of the staff edit',
          });
          await event('family.person_updated', 'family', family!, {
            subject: mum,
            at: '2026-12-02T10:00:01Z',
            marker: 'staff edit',
          });

          const page = await new AuditService(tx as unknown as PrismaService).listHistory(
            'auth',
            ORG,
            'family',
            family!,
            {},
          );
          expect(
            page.events.map((row) => (row.details as { marker: string }).marker).sort(),
          ).toEqual([
            'child details',
            'grade',
            'guardian profile',
            'renamed',
            'staff edit',
          ]);
          throw new Rollback();
        },
        {
          timeout: 60_000,
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        },
      ),
    ).rejects.toThrow(Rollback);
  });
});
