/**
 * public.has_org_permission against a real Postgres with the Supabase migrations
 * applied: for every permission the database checks, it must agree with
 * resolveOrgPermissions, which apps/api uses. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter @iconicedu/api exec jest has-org-permission.db
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  DATABASE_CHECKED_PERMISSION_KEYS,
  resolveOrgPermissions,
  type BuiltinRoleOverrides,
  type RoleKey,
} from '@iconicedu/shared-types';

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

type Person = {
  name: string;
  roles: RoleKey[];
  customRole?: string[];
};

type Org = { overrides: BuiltinRoleOverrides; people: Person[] };

const PEOPLE: Person[] = [
  { name: 'owner', roles: ['owner'] },
  { name: 'admin', roles: ['admin'] },
  { name: 'staff', roles: ['staff'] },
  { name: 'staff with a posting role', roles: ['staff'], customRole: ['messages.post'] },
  { name: 'staff with an empty role', roles: ['staff'], customRole: [] },
  {
    name: 'admin and staff with a custom role',
    roles: ['admin', 'staff'],
    customRole: ['messages.view'],
  },
  { name: 'tutor', roles: ['educator'] },
  { name: 'parent', roles: ['guardian'] },
  { name: 'no role', roles: [] },
];

const ORGS: Record<string, Org> = {
  'default sets': { overrides: {}, people: PEOPLE },
  'changed sets': {
    overrides: {
      admin: ['messages.view', 'users.view'],
      staff: ['messages.moderate'],
    },
    people: PEOPLE,
  },
};

describeDb('has_org_permission (database)', () => {
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  async function personIn(
    tx: Prisma.TransactionClient,
    orgId: string,
    person: Person,
  ): Promise<string> {
    const authUserId = randomUUID();
    const accountId = randomUUID();
    await tx.$executeRaw`insert into auth.users (id, email) values (${authUserId}::uuid, ${authUserId + '@example.test'})`;
    await tx.$executeRaw`insert into public.accounts (id, org_id, auth_user_id) values (${accountId}::uuid, ${orgId}::uuid, ${authUserId}::uuid)`;
    for (const role of person.roles) {
      await tx.$executeRaw`insert into public.user_roles (org_id, account_id, role_key)
        values (${orgId}::uuid, ${accountId}::uuid, ${role}::text::public.role_key)`;
    }
    if (person.customRole) {
      const roleId = randomUUID();
      await tx.$executeRaw`insert into public.org_custom_roles (id, org_id, name, permissions)
        values (${roleId}::uuid, ${orgId}::uuid, ${'Role ' + roleId.slice(0, 8)}, ${JSON.stringify(person.customRole)}::jsonb)`;
      await tx.$executeRaw`insert into public.org_member_custom_roles (org_id, account_id, custom_role_id)
        values (${orgId}::uuid, ${accountId}::uuid, ${roleId}::uuid)`;
    }
    return authUserId;
  }

  async function holds(
    tx: Prisma.TransactionClient,
    authUserId: string,
    orgId: string,
    permission: string,
  ): Promise<boolean> {
    await tx.$executeRaw`select set_config('request.jwt.claims', ${JSON.stringify({ sub: authUserId })}, true)`;
    const [row] = await tx.$queryRaw<Array<{ allowed: boolean; forUser: boolean }>>`
      select public.has_org_permission(${orgId}::uuid, ${permission}) as allowed,
        public.has_org_permission_for_user(${orgId}::uuid, ${authUserId}::uuid, ${permission}) as "forUser"`;
    // The signed-in check and the any-user check must give the same answer.
    expect(row?.forUser).toBe(row?.allowed);
    return Boolean(row?.allowed);
  }

  it.each(Object.entries(ORGS))(
    'agrees with resolveOrgPermissions for %s',
    async (_label, org) => {
      const mismatches: string[] = [];
      await expect(
        prisma.$transaction(
          async (tx) => {
            const orgId = randomUUID();
            await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${orgId}::uuid, 'Permissions spec', ${'permissions-spec-' + orgId})`;
            for (const [role, permissions] of Object.entries(org.overrides)) {
              await tx.$executeRaw`insert into public.org_builtin_role_permissions (org_id, role_key, permissions)
                values (${orgId}::uuid, ${role}, ${JSON.stringify(permissions)}::jsonb)`;
            }
            for (const person of org.people) {
              const authUserId = await personIn(tx, orgId, person);
              const expected = resolveOrgPermissions({
                roles: person.roles,
                customRolePermissions: person.customRole ?? null,
                builtinOverrides: org.overrides,
              });
              for (const permission of DATABASE_CHECKED_PERMISSION_KEYS) {
                const actual = await holds(tx, authUserId, orgId, permission);
                if (actual !== expected.includes(permission)) {
                  mismatches.push(`${person.name}: ${permission} is ${actual} in SQL`);
                }
              }
            }
            throw new Rollback();
          },
          { timeout: 30_000 },
        ),
      ).rejects.toThrow(Rollback);
      expect(mismatches).toEqual([]);
    },
  );

  it('keeps asking about another user to the service role', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`set local role authenticated`;
        await tx.$queryRaw`select public.has_org_permission_for_user(${randomUUID()}::uuid, ${randomUUID()}::uuid, 'sessions.host')`;
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it('answers no for someone signed in to another organization', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        const home = randomUUID();
        const other = randomUUID();
        await tx.$executeRaw`insert into public.orgs (id, name, slug) values
          (${home}::uuid, 'Home', ${'permissions-spec-' + home}),
          (${other}::uuid, 'Other', ${'permissions-spec-' + other})`;
        const owner = await personIn(tx, home, { name: 'owner', roles: ['owner'] });
        expect(await holds(tx, owner, home, 'messages.view')).toBe(true);
        expect(await holds(tx, owner, other, 'messages.view')).toBe(false);
        throw new Rollback();
      }),
    ).rejects.toThrow(Rollback);
  });
});
