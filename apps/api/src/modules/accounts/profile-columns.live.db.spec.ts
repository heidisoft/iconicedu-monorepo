import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';

const describeLive = liveTestsEnabled ? describe : describe.skip;

/** Staff's own columns on a profile; only the API (service role) reads or writes them. */
const STAFF_ONLY = ['notes_internal', 'lead_source'];

/**
 * Members read each other's profiles (names, avatars) but never what staff note about
 * them (migration 20261230030000).
 */
describeLive('profile columns members may read (live)', () => {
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
      update public.profiles set notes_internal = 'Late payer', lead_source = 'Flyer'
       where id = ${dad.profileId}::uuid`;
  }, 60_000);
  afterAll(async () => {
    await prisma?.$disconnect();
    await world?.stop();
  }, 60_000);

  it('shows another member’s name but never staff’s notes', async () => {
    const { data, error } = await as(mum)
      .from('profiles')
      .select('id, display_name')
      .eq('id', dad.profileId)
      .single<{ id: string; display_name: string }>();
    expect(error).toBeNull();
    expect(data?.display_name).toBeTruthy();
    for (const person of [mum, staff]) {
      const notes = await as(person)
        .from('profiles')
        .select('notes_internal')
        .eq('id', dad.profileId);
      expect(notes.error?.message).toMatch(/permission denied/);
      const everything = await as(person).from('profiles').select('*').limit(1);
      expect(everything.error?.message).toMatch(/permission denied/);
    }
  });

  it('lets a member edit their own profile, but not staff’s columns', async () => {
    const own = await as(mum)
      .from('profiles')
      .update({ bio: 'Hello' })
      .eq('id', mum.profileId)
      .select('bio');
    expect(own.error).toBeNull();
    const notes = await as(mum)
      .from('profiles')
      .update({ notes_internal: 'mine' })
      .eq('id', mum.profileId);
    expect(notes.error?.message).toMatch(/permission denied/);
  });

  it('grants members every other column, including ones added later', async () => {
    const rows = await prisma.$queryRaw<Array<{ column: string; missing: string[] }>>`
      select c.column_name as "column",
             array(select p from unnest(array['SELECT', 'INSERT', 'UPDATE']) as p
                    where not has_column_privilege('authenticated', 'public.profiles',
                                                   c.column_name, p)) as missing
        from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = 'profiles'`;
    const wrong = rows.filter((row) =>
      STAFF_ONLY.includes(row.column) ? row.missing.length < 3 : row.missing.length > 0,
    );
    // A new column must be granted to members in its migration, or kept off with these.
    expect(wrong).toEqual([]);
  });
});
