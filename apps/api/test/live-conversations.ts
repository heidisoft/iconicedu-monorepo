/**
 * Real people in a throwaway organization on the local Supabase stack, for specs that
 * run the services against real row-level security and functions. Opt in with:
 *
 *   LIVE_SUPABASE_TESTS=1 pnpm --filter api exec jest live.db
 *
 * Refuses to run against anything but this machine, and removes what it made.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { Client } from 'pg';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ORG_ADD_ON_KEYS, type OrgAddOnKey } from '@iconicedu/shared-types';

export const liveTestsEnabled = process.env.LIVE_SUPABASE_TESTS === '1';

export type PersonKind = 'guardian' | 'educator' | 'child' | 'staff';
export type Person = {
  authUserId: string;
  accountId: string;
  profileId: string;
  token: string;
};

/** Only the Supabase values: nothing here may reach analytics or other services. */
function loadLocalSupabaseEnv() {
  const values = parseEnv(readFileSync(resolve(__dirname, '../.env'), 'utf8'));
  for (const key of [
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_ANON_KEY',
    'DATABASE_URL',
  ]) {
    process.env[key] ??= values[key];
  }
}

function must<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

export class LiveConversations {
  readonly orgId = randomUUID();
  readonly service: SupabaseClient;
  private readonly authUserIds: string[] = [];

  constructor() {
    loadLocalSupabaseEnv();
    for (const url of [process.env.SUPABASE_URL!, process.env.DATABASE_URL!]) {
      if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
        throw new Error('Live specs only run against a local Supabase');
      }
    }
    this.service = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } },
    );
  }

  /**
   * Creates the organization with every add-on on (ADR-040 §8), so specs of the
   * features behind them run as before. Specs of the add-ons switch them off.
   */
  async start(options: { addOns?: boolean } = {}) {
    must(
      await this.service.from('orgs').insert({
        id: this.orgId,
        name: 'Live conversations spec',
        slug: `live-${this.orgId}`,
      }),
    );
    if (options.addOns !== false)
      must(
        await this.service.from('org_add_ons').insert(
          ORG_ADD_ON_KEYS.map((addOn) => ({
            org_id: this.orgId,
            add_on: addOn,
            enabled: true,
          })),
        ),
      );
  }

  /** Switches an add-on, as an owner would in Settings → Add-ons. */
  async setAddOn(addOn: OrgAddOnKey, enabled: boolean) {
    must(
      await this.service
        .from('org_add_ons')
        .upsert(
          { org_id: this.orgId, add_on: addOn, enabled },
          { onConflict: 'org_id,add_on' },
        ),
    );
  }

  /** Someone who can sign in. `role` also gives them an owner, admin or staff role. */
  async person(
    kind: PersonKind,
    options: { role?: 'owner' | 'admin' | 'staff'; status?: string; name?: string } = {},
  ): Promise<Person> {
    const email = `${randomUUID()}@example.invalid`;
    const password = randomUUID();
    const { data, error } = await this.service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(error?.message ?? 'No user');
    this.authUserIds.push(data.user.id);

    const accountId = randomUUID();
    const profileId = randomUUID();
    must(
      await this.service.from('accounts').insert({
        id: accountId,
        org_id: this.orgId,
        auth_user_id: data.user.id,
        email,
        status: options.status ?? 'active',
        onboarding_completed_at: new Date().toISOString(),
      }),
    );
    must(
      await this.service.from('profiles').insert({
        id: profileId,
        org_id: this.orgId,
        account_id: accountId,
        kind,
        display_name: options.name ?? `${kind} ${profileId.slice(0, 4)}`,
        avatar_source: 'seed',
        timezone: 'UTC',
      }),
    );
    if (options.role) {
      must(
        await this.service
          .from('user_roles')
          .insert({ org_id: this.orgId, account_id: accountId, role_key: options.role }),
      );
    }
    const session = await createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } },
    ).auth.signInWithPassword({ email, password });
    if (!session.data.session) throw new Error(session.error?.message ?? 'No session');
    return {
      authUserId: data.user.id,
      accountId,
      profileId,
      token: session.data.session.access_token,
    };
  }

  async family(guardians: Person[], children: Person[]): Promise<string> {
    const familyId = randomUUID();
    must(
      await this.service
        .from('families')
        .insert({ id: familyId, org_id: this.orgId, display_name: 'Family' }),
    );
    must(
      await this.service.from('family_links').insert(
        guardians.flatMap((guardian) =>
          children.map((child) => ({
            org_id: this.orgId,
            family_id: familyId,
            guardian_account_id: guardian.accountId,
            child_account_id: child.accountId,
            relation: 'guardian',
          })),
        ),
      ),
    );
    return familyId;
  }

  /** An active class whose people are participants and members of its channel. */
  async classroom(people: Person[]): Promise<{ spaceId: string; channelId: string }> {
    const spaceId = randomUUID();
    must(
      await this.service.from('learning_spaces').insert({
        id: spaceId,
        org_id: this.orgId,
        kind: 'small_group',
        status: 'active',
        title: 'Class',
      }),
    );
    must(
      await this.service.from('learning_space_participants').insert(
        people.map((person) => ({
          org_id: this.orgId,
          learning_space_id: spaceId,
          profile_id: person.profileId,
        })),
      ),
    );
    const channelId = await this.channel(people, {
      purpose: 'learning-space',
      primary_entity_kind: 'learning_space',
      primary_entity_id: spaceId,
    });
    must(
      await this.service.from('learning_space_channels').insert({
        org_id: this.orgId,
        learning_space_id: spaceId,
        channel_id: channelId,
        is_primary: true,
      }),
    );
    return { spaceId, channelId };
  }

  async channel(members: Person[], values: Record<string, unknown> = {}) {
    const id = randomUUID();
    must(
      await this.service.from('channels').insert({
        id,
        org_id: this.orgId,
        kind: 'channel',
        topic: 'Channel',
        visibility: 'private',
        purpose: 'general',
        ...values,
      }),
    );
    if (members.length) {
      must(
        await this.service.from('channel_members').insert(
          members.map((member) => ({
            org_id: this.orgId,
            channel_id: id,
            profile_id: member.profileId,
          })),
        ),
      );
    }
    return id;
  }

  async rows(table: string, match: Record<string, unknown>) {
    return must(await this.service.from(table).select('*').match(match)) as Array<
      Record<string, unknown>
    >;
  }

  /**
   * Removes the organization and its people. In SQL, in one transaction: classes refuse a
   * plain delete, and removing a profile writes contact history that has to go last.
   */
  async stop() {
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query('begin');
      await db.query("select set_config('app.allow_class_hard_delete', 'on', true)");
      // Threads and their messages point at each other.
      await db.query('update public.messages set thread_id = null where org_id = $1', [
        this.orgId,
      ]);
      for (const table of [
        'channel_files',
        'channel_media',
        'threads',
        'messages',
        'channels',
        'class_session_completions',
        'class_schedules',
        'learning_spaces',
        'family_links',
        'profiles',
      ]) {
        await db.query(`delete from public.${table} where org_id = $1`, [this.orgId]);
      }
      await db.query('delete from public.orgs where id = $1', [this.orgId]);
      await db.query('delete from auth.users where id = any($1::uuid[])', [
        this.authUserIds,
      ]);
      await db.query('commit');
    } finally {
      await db.end();
    }
  }
}
