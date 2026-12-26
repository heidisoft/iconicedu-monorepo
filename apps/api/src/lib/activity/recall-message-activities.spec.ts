import { createFakeSupabase, type FakeSupabase } from '../../../test/fake-supabase';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { recallMessageActivities } from './recall-message-activities';

/**
 * Ported from apps/web `app/actions/messages.stored.test.ts` (ADR-038 phase 2):
 * deleting a message withdraws the activity it made, and nothing else.
 */
const NOW_FIELDS = { deleted_at: null };
let service: FakeSupabase;

beforeEach(() => {
  service = createFakeSupabase({
    activity_events: [
      {
        id: 'e-msg',
        org_id: 'org-1',
        object_ref: { kind: 'message', id: 'm-1' },
        ...NOW_FIELDS,
      },
      {
        id: 'e-other',
        org_id: 'org-1',
        object_ref: { kind: 'message', id: 'm-2' },
        ...NOW_FIELDS,
      },
      {
        id: 'e-x-org',
        org_id: 'org-2',
        object_ref: { kind: 'message', id: 'm-1' },
        ...NOW_FIELDS,
      },
    ],
    activity_feed_items: [
      { id: 'i-1', org_id: 'org-1', source_event_id: 'e-msg', ...NOW_FIELDS },
      { id: 'i-2', org_id: 'org-1', source_event_id: 'e-other', ...NOW_FIELDS },
    ],
  });
});

it('soft-deletes only the message’s events and the feed items they made', async () => {
  await recallMessageActivities(service as unknown as SupabaseServiceClient, {
    orgId: 'org-1',
    messageId: 'm-1',
    actorProfileId: 'profile-1',
    now: '2026-12-25T00:00:00Z',
  });

  const deleted = (table: string) =>
    service.tables[table]!.filter((row) => row.deleted_at).map((row) => row.id);
  expect(deleted('activity_events')).toEqual(['e-msg']);
  expect(deleted('activity_feed_items')).toEqual(['i-1']);
  expect(service.tables.activity_events![0]).toMatchObject({
    deleted_by: 'profile-1',
    updated_by: 'profile-1',
  });
});

it('does nothing when the message made no activity', async () => {
  await recallMessageActivities(service as unknown as SupabaseServiceClient, {
    orgId: 'org-1',
    messageId: 'm-quiet',
    actorProfileId: 'profile-1',
    now: '2026-12-25T00:00:00Z',
  });
  expect(service.tables.activity_events!.every((row) => !row.deleted_at)).toBe(true);
  expect(service.tables.activity_feed_items!.every((row) => !row.deleted_at)).toBe(true);
});
