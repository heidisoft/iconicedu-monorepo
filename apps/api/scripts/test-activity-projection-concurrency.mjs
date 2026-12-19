import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';

// Deliberately limited to the disposable local Supabase database.
test('concurrent identical projections return the same row with one insert', async () => {
  const pool = new pg.Pool({
    connectionString: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  });
  const org = randomUUID();
  const user = randomUUID();
  const account = randomUUID();
  const profile = randomUUID();
  const event = randomUUID();
  const first = await pool.connect();
  const second = await pool.connect();
  try {
    await first.query('begin');
    await first.query('insert into public.orgs(id,name,slug) values ($1,$2,$3)', [
      org,
      'Projection concurrency test',
      `projection-${org}`,
    ]);
    await first.query('insert into auth.users(id) values ($1)', [user]);
    await first.query(
      'insert into public.accounts(id,org_id,auth_user_id) values ($1,$2,$3)',
      [account, org, user],
    );
    await first.query(
      "insert into public.profiles(id,org_id,account_id,kind,display_name,avatar_source) values ($1,$2,$3,'guardian','Test','seed')",
      [profile, org, account],
    );
    await first.query(
      "insert into public.activity_events(id,org_id,event_type,occurred_at,source_kind,scope) values ($1,$2,'test.projected',now(),'system','{}')",
      [event, org],
    );
    await first.query('commit');
    const row = {
      org_id: org,
      recipient_profile_id: profile,
      source_event_id: event,
      dedupe_key: `projection:${event}`,
      kind: 'leaf',
      occurred_at: new Date().toISOString(),
      tab_key: 'all',
      audience: {},
      verb: 'created',
      content: {},
      is_read: false,
    };
    const sql = 'select * from public.upsert_activity_feed_projection($1::jsonb)';
    await first.query('begin');
    const inserted = await first.query(sql, [row]);
    await second.query("set statement_timeout = '10s'");
    const replay = second.query(sql, [row]);
    // Confirm the second session actually waits on the uncommitted first insert.
    let blocked = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const state = await first.query(
        'select cardinality(pg_blocking_pids($1)) > 0 as blocked',
        [second.processID],
      );
      if (state.rows[0].blocked) {
        blocked = true;
        break;
      }
      await delay(20);
    }
    await first.query('commit');
    const unchanged = await replay;
    assert.equal(blocked, true, 'second transaction waited on the first');
    assert.equal(inserted.rows[0].write_action, 'inserted');
    assert.equal(unchanged.rows[0].write_action, 'unchanged');
    assert.equal(inserted.rows[0].item_id, unchanged.rows[0].item_id);
    const count = await first.query(
      'select count(*)::int as count from public.activity_feed_items where source_event_id=$1',
      [event],
    );
    assert.equal(count.rows[0].count, 1);
  } finally {
    try {
      await first.query('rollback');
      await second.query('rollback');
      await first.query('delete from public.activity_feed_items where org_id=$1', [org]);
      await first.query('delete from public.activity_events where org_id=$1', [org]);
      await first.query('delete from public.profiles where org_id=$1', [org]);
      await first.query('delete from public.accounts where org_id=$1', [org]);
      await first.query('delete from public.profile_change_events where org_id=$1', [
        org,
      ]);
      await first.query('delete from public.orgs where id=$1', [org]);
      await first.query('delete from auth.users where id=$1', [user]);
    } finally {
      first.release();
      second.release();
      await pool.end();
    }
  }
});
