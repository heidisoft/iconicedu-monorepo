import { InternalServerErrorException } from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/**
 * Withdraws the activity a deleted message made: its events, matched by
 * `object_ref`, and the feed items those events produced. Soft-deletes only,
 * so the audit columns record who withdrew them.
 */
export async function recallMessageActivities(
  supabase: SupabaseServiceClient,
  input: { orgId: string; messageId: string; actorProfileId: string; now: string },
) {
  const { data: events, error: eventsError } = await supabase
    .from('activity_events')
    .select('id')
    .eq('org_id', input.orgId)
    .contains('object_ref', { kind: 'message', id: input.messageId })
    .is('deleted_at', null)
    .returns<Array<{ id: string }>>();
  if (eventsError) throw new InternalServerErrorException(eventsError.message);

  const eventIds = (events ?? []).map((row) => row.id);
  if (!eventIds.length) return;

  const softDelete = {
    deleted_at: input.now,
    deleted_by: input.actorProfileId,
    updated_at: input.now,
    updated_by: input.actorProfileId,
  };

  const { error: deleteEventsError } = await supabase
    .from('activity_events')
    .update(softDelete)
    .eq('org_id', input.orgId)
    .in('id', eventIds)
    .is('deleted_at', null);
  if (deleteEventsError)
    throw new InternalServerErrorException(deleteEventsError.message);

  const { data: items, error: itemsError } = await supabase
    .from('activity_feed_items')
    .select('id')
    .eq('org_id', input.orgId)
    .in('source_event_id', eventIds)
    .is('deleted_at', null)
    .returns<Array<{ id: string }>>();
  if (itemsError) throw new InternalServerErrorException(itemsError.message);

  const itemIds = (items ?? []).map((row) => row.id);
  if (!itemIds.length) return;

  const { error: deleteItemsError } = await supabase
    .from('activity_feed_items')
    .update(softDelete)
    .eq('org_id', input.orgId)
    .in('id', itemIds)
    .is('deleted_at', null);
  if (deleteItemsError) throw new InternalServerErrorException(deleteItemsError.message);
}
