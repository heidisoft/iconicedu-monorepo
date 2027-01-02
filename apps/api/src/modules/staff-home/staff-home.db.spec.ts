/**
 * The staff home counts against a real Postgres with the Supabase migrations
 * applied. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest staff-home.db
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { StaffHomeService } from './staff-home.service';

jest.mock('@iconicedu/api/lib/auth/org-access', () => ({ loadOrgAccess: jest.fn() }));

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

const NOW = new Date('2026-12-07T12:00:00Z');

describeDb('staff home counts (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  it('counts only this organization, current people and open problems', async () => {
    jest.mocked(loadOrgAccess).mockResolvedValue({
      roles: ['staff'],
      permissions: ['classrooms.view', 'classrooms.attendance', 'users.view'],
    } as never);

    await prisma
      .$transaction(async (tx) => {
        const org = randomUUID();
        const otherOrg = randomUUID();
        for (const id of [org, otherOrg]) {
          await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${id}::uuid, 'Staff home', ${'staff-home-spec-' + id})`;
          await tx.$executeRaw`insert into public.learning_spaces (org_id, kind, status, title)
            values (${id}::uuid, 'one_on_one', 'active', 'Algebra')`;
        }
        await tx.$executeRaw`insert into public.learning_spaces (org_id, kind, status, title)
          values (${org}::uuid, 'one_on_one', 'paused', 'Paused')`;

        const addPerson = async (kind: string, status: string) => {
          const account = randomUUID();
          const profile = randomUUID();
          await tx.$executeRaw`insert into public.accounts (id, org_id, status)
            values (${account}::uuid, ${org}::uuid, ${status}::public.account_status)`;
          await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
            values (${profile}::uuid, ${org}::uuid, ${account}::uuid, ${kind}::public.profile_kind)`;
          return profile;
        };
        const tutor = await addPerson('educator', 'active');
        await addPerson('educator', 'invited');
        await addPerson('educator', 'deleted');
        const student = await addPerson('child', 'active');

        const schedule = randomUUID();
        await tx.$executeRaw`insert into public.class_schedules
            (id, org_id, title, start_at, end_at, status, visibility, source_kind, source_created_by_user_id)
          values (${schedule}::uuid, ${org}::uuid, 'Algebra', '2026-08-01T10:00:00Z', '2026-08-01T11:00:00Z',
                  'scheduled', 'internal', 'manual', ${tutor}::uuid)`;
        const addCompletion = (profile: string, endAt: string, status: string) =>
          tx.$executeRaw`insert into public.class_session_completions
              (org_id, schedule_id, occurrence_key, profile_id, role, status, session_end_at, expires_at)
            values (${org}::uuid, ${schedule}::uuid, ${new Date(endAt)}, ${profile}::uuid, 'child',
                    ${status}::public.class_session_completion_status, ${new Date(endAt)}, ${new Date(endAt)})`;
        // One open problem reported by both people counts once.
        await addCompletion(tutor, '2026-12-01T11:00:00Z', 'disputed');
        await addCompletion(student, '2026-12-01T11:00:00Z', 'disputed');
        // Someone confirmed this one, so the sessions page shows it as completed.
        await addCompletion(tutor, '2026-12-02T11:00:00Z', 'disputed');
        await addCompletion(student, '2026-12-02T11:00:00Z', 'confirmed');
        // Older than the sessions page goes back.
        await addCompletion(tutor, '2026-08-01T11:00:00Z', 'disputed');

        const service = new StaffHomeService(tx as never, {} as never, {} as never);
        await expect(service.get('auth-1', org, NOW)).resolves.toEqual({
          activeClassrooms: 1,
          people: { students: 1, tutors: 2 },
          attention: [
            { kind: 'disputed_sessions', count: 1 },
            { kind: 'invited_people', count: 1 },
          ],
          attentionIncomplete: false,
        });
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
  });
});
