import { createClient } from '@supabase/supabase-js';
import {
  LiveConversations,
  liveTestsEnabled,
  type Person,
} from '../../../test/live-conversations';
import { ProfileSettingsService } from './profile-settings.service';
import { ProfilesService } from './profiles.service';

const describeLive = liveTestsEnabled ? describe : describe.skip;

type SettingsResult = { profile: Record<string, unknown> };

/**
 * City and postal code live in profile_private_details (migration 20261230060000): the
 * person and their guardians read them, other members of the academy do not.
 */
describeLive('city and postal code stay with the person and their family (live)', () => {
  let world: LiveConversations;
  let mum: Person, kid: Person, tutor: Person, otherParent: Person;
  const profiles = new ProfilesService({ seedDefaults: async () => {} } as never);
  const settings = new ProfileSettingsService();

  const as = (person: Person) =>
    createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${person.token}` } },
    });

  beforeAll(async () => {
    world = new LiveConversations();
    await world.start();
    [mum, kid, tutor, otherParent] = await Promise.all([
      world.person('guardian', { name: 'Mum' }),
      world.person('child', { name: 'Kid' }),
      world.person('educator', { name: 'Tutor' }),
      world.person('guardian', { name: 'Other parent' }),
    ]);
    await world.family([mum], [kid]);
    // Everyone shares a class, so they can all read each other's profiles.
    await world.classroom([mum, kid, tutor, otherParent]);
  }, 60_000);
  afterAll(async () => {
    await world?.stop();
  }, 60_000);

  it('shows the person their own address and hides it from other members', async () => {
    await profiles.updateLocation(mum.token, mum.profileId, {
      countryCode: 'US',
      city: 'Brooklyn',
      region: 'NY',
      postalCode: '11201',
    });

    const own = (await profiles.get(mum.token, mum.profileId)) as Record<string, unknown>;
    expect(own).toMatchObject({
      city: 'Brooklyn',
      postal_code: '11201',
      region: 'New York',
      country_name: 'United States',
    });

    for (const reader of [tutor, otherParent]) {
      const seen = (await profiles.get(reader.token, mum.profileId)) as Record<
        string,
        unknown
      >;
      expect(seen.display_name).toBe('Mum');
      // The region and country stay visible; the city and postal code do not.
      expect(seen).toMatchObject({ region: 'New York', city: null, postal_code: null });
      const direct = await as(reader)
        .from('profile_private_details')
        .select('*')
        .eq('profile_id', mum.profileId);
      expect(direct.error).toBeNull();
      expect(direct.data).toEqual([]);
    }
  });

  it('lets a guardian read and change their child’s address', async () => {
    const saved = (await settings.save(kid.token, kid.profileId, {
      section: 'location',
      values: {
        location: {
          countryCode: 'US',
          city: 'Queens',
          region: 'NY',
          postalCode: '11375',
        },
      },
    })) as Record<string, unknown>;
    expect(saved).toMatchObject({ city: 'Queens', postal_code: '11375' });

    const [fromList] = (await profiles.list(mum.token, [kid.profileId])) as Array<
      Record<string, unknown>
    >;
    expect(fromList).toMatchObject({ city: 'Queens', postal_code: '11375' });
    const fromSettings = (await settings.get(mum.token, kid.profileId)) as SettingsResult;
    expect(fromSettings.profile).toMatchObject({ city: 'Queens', postal_code: '11375' });

    const [tutorView] = (await profiles.list(tutor.token, [kid.profileId])) as Array<
      Record<string, unknown>
    >;
    expect(tutorView).toMatchObject({ city: null, postal_code: null });
  });

  it('replaces a saved address through settings', async () => {
    await settings.save(mum.token, mum.profileId, {
      section: 'location',
      values: {
        location: {
          countryCode: 'US',
          city: 'Albany',
          region: 'NY',
          postalCode: '12207',
        },
      },
    });
    const after = (await settings.get(mum.token, mum.profileId)) as SettingsResult;
    expect(after.profile).toMatchObject({ city: 'Albany', postal_code: '12207' });
  });

  it('lets no member write the table directly', async () => {
    for (const person of [mum, tutor]) {
      const write = await as(person).from('profile_private_details').upsert({
        profile_id: person.profileId,
        org_id: world.orgId,
        city: 'Nowhere',
      });
      expect(write.error?.message).toMatch(/permission denied/);
    }
  });

  it('removes city and postal code from profiles, so select * shows neither', async () => {
    const everything = await as(tutor)
      .from('profiles')
      .select('*')
      .eq('id', mum.profileId)
      .single<Record<string, unknown>>();
    expect(everything.error).toBeNull();
    expect(everything.data).not.toHaveProperty('city');
    expect(everything.data).not.toHaveProperty('postal_code');
  });
});
