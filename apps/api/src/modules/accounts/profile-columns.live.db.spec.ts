import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/**
 * Members read each other's profiles whole (names, avatars, `select *`), and never what staff
 * note about a person, which lives in profile_staff_notes (migration 20261230050000).
 */
describeLive('profiles and staff notes members may read (live)', () => {
  let world: LiveConversations;
  let prisma: PrismaClient;
  let staff: Person, mum: Person, dad: Person;

  const as = (person: Person) =>
    createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${person.token}` } },
    });

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    });
    [staff, mum, dad] = await Promise.all([
      world.person('staff', { role: 'admin', name: 'Ada' }),
      world.person('guardian', { name: 'Mum' }),
      world.person('guardian', { name: 'Dad' }),
    ]);
    await prisma.$executeRaw`
      insert into public.profile_staff_notes (profile_id, org_id, notes_internal, lead_source)
      values (${dad.profileId}::uuid, ${world.orgId}::uuid, 'Late payer', 'Flyer')`;
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('lets a member read profiles whole, as the apps do with select *', async () => {
    for (const person of [mum, staff]) {
      const everything = await as(person)
        .from('profiles')
        .select('*')
        .eq('id', dad.profileId)
        .single<Record<string, unknown>>();
      expect(everything.error).toBeNull();
      expect(everything.data?.display_name).toBeTruthy();
      expect(everything.data).not.toHaveProperty('notes_internal');
    }
    // An embedded read, as the API's joins make.
    const embedded = await as(mum)
      .from('accounts')
      .select('id, profile:profiles!account_id(*)')
      .eq('id', mum.accountId)
      .single();
    expect(embedded.error).toBeNull();
  });

  it('keeps staff’s notes from every member, staff included', async () => {
    for (const person of [mum, staff]) {
      const notes = await as(person).from('profile_staff_notes').select('*');
      expect(notes.error?.message).toMatch(/permission denied/);
      const write = await as(person).from('profile_staff_notes').insert({
        profile_id: person.profileId,
        org_id: world.orgId,
        notes_internal: 'mine',
      });
      expect(write.error?.message).toMatch(/permission denied/);
    }
  });

  it('lets a member edit their own profile', async () => {
    const own = await as(mum)
      .from('profiles')
      .update({ bio: 'Hello' })
      .eq('id', mum.profileId)
      .select('bio');
    expect(own.error).toBeNull();
  });

  it('grants members every column of profiles, including ones added later', async () => {
    const rows = await prisma.$queryRaw<Array<{ column: string }>>`
      select c.column_name as "column"
        from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = 'profiles'
         and not has_column_privilege('authenticated', 'public.profiles', c.column_name,
                                      'SELECT')`;
    // Something only staff may see belongs in profile_staff_notes, not a revoked column:
    // a column revoke makes every `select *` on profiles fail.
    expect(rows).toEqual([]);
  });
});
