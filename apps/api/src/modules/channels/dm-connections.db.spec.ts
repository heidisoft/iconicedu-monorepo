/**
 * Who may be offered as a new direct message, against a real Postgres with the Supabase
 * migrations applied. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest dm-connections.db
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

describeDb('direct message connections (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  it('connects people by active class and family, never two families', async () => {
    await prisma
      .$transaction(async (tx) => {
        const org = randomUUID();
        await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${org}::uuid, 'DM', ${'dm-spec-' + org})`;

        const names = new Map<string, string>();
        const person = async (name: string, kind: string) => {
          const account = randomUUID();
          const id = randomUUID();
          await tx.$executeRaw`insert into public.accounts (id, org_id, status)
            values (${account}::uuid, ${org}::uuid, 'active')`;
          await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
            values (${id}::uuid, ${org}::uuid, ${account}::uuid, ${kind}::public.profile_kind)`;
          names.set(id, name);
          return { id, account };
        };
        const family = async (
          parent: { account: string },
          ...children: Array<{ account: string }>
        ) => {
          const id = randomUUID();
          await tx.$executeRaw`insert into public.families (id, org_id, display_name)
            values (${id}::uuid, ${org}::uuid, 'Family')`;
          for (const child of children)
            await tx.$executeRaw`insert into public.family_links
              (org_id, family_id, guardian_account_id, child_account_id, relation)
              values (${org}::uuid, ${id}::uuid, ${parent.account}::uuid, ${child.account}::uuid, 'guardian')`;
        };
        const classroom = async (status: string, ...members: Array<{ id: string }>) => {
          const id = randomUUID();
          await tx.$executeRaw`insert into public.learning_spaces (id, org_id, kind, status, title)
            values (${id}::uuid, ${org}::uuid, 'small_group', ${status}::public.learning_space_status, 'Class')`;
          for (const member of members)
            await tx.$executeRaw`insert into public.learning_space_participants (org_id, learning_space_id, profile_id)
              values (${org}::uuid, ${id}::uuid, ${member.id}::uuid)`;
        };

        const tutor = await person('tutor', 'educator');
        const coTutor = await person('co-tutor', 'educator');
        const formerTutor = await person('former tutor', 'educator');
        const staff = await person('staff', 'staff');
        await person('other staff', 'staff');
        const ann = await person('Ann', 'child');
        const annParent = await person('Ann’s parent', 'guardian');
        const sibling = await person('Ann’s sibling', 'child');
        const bob = await person('Bob', 'child');
        const bobParent = await person('Bob’s parent', 'guardian');
        await family(annParent, ann, sibling);
        await family(bobParent, bob);
        // Ann's parent is not a member of the class; Bob's is.
        await classroom('active', tutor, coTutor, staff, ann, bob, bobParent);
        await classroom('archived', formerTutor, ann);

        const connected = async ({ id }: { id: string }, inOrg = org) =>
          (
            await tx.$queryRaw<Array<{ id: string }>>`
              select id::text from public.direct_message_connected_profile_ids(
                ${inOrg}::uuid, ${id}::uuid) as t(id)`
          )
            .map((row) => names.get(row.id))
            .sort();

        expect(await connected(tutor)).toEqual(
          ['Ann', 'Ann’s parent', 'Bob', 'Bob’s parent', 'co-tutor', 'staff'].sort(),
        );
        expect(await connected(annParent)).toEqual(
          ['Ann', 'Ann’s sibling', 'co-tutor', 'staff', 'tutor'].sort(),
        );
        expect(await connected(ann)).toEqual(
          ['Ann’s parent', 'co-tutor', 'staff', 'tutor'].sort(),
        );
        expect(await connected(sibling)).toEqual(['Ann’s parent']);
        expect(await connected(formerTutor)).toEqual([]);
        expect(await connected(tutor, randomUUID())).toEqual([]);

        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
  }, 30_000);
});
