import { OnboardingService } from './onboarding.service';

/** A signed-in person with a name, phone and time zone, but no city or region. */
function setup(kind: string, timezone = 'America/New_York') {
  const rows: Record<string, unknown> = {
    accounts: {
      id: 'account',
      org_id: 'org',
      primary_role: kind,
      phone_e164: '+15555550100',
    },
    profiles: { id: 'profile', kind, first_name: 'Test', last_name: 'Person', timezone },
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'is', 'order']) query[method] = () => query;
    query.limit = () =>
      Object.assign(Promise.resolve({ data: [{}], error: null }), {
        maybeSingle: async () => ({ data: rows[table], error: null }),
      });
    return query;
  };
  const service = new OnboardingService({} as never, {} as never, {} as never);
  Object.assign(service, {
    requireUser: async () => ({ user: { id: 'user' }, serviceSupabase: { from } }),
  });
  return service;
}

it('counts a parent as finished without a city or region', async () => {
  const status = await setup('guardian').getStatus('token');
  expect(status.isComplete).toBe(true);
  expect(status.flags.hasLocation).toBe(false);
});

it('still needs a time zone from a parent', async () => {
  expect((await setup('guardian', 'UTC').getStatus('token')).isComplete).toBe(false);
});

it('still needs a location from a tutor', async () => {
  expect((await setup('educator').getStatus('token')).isComplete).toBe(false);
});
