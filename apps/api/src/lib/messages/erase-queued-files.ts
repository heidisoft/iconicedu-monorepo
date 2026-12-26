import { Logger } from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

const logger = new Logger('EraseQueuedFiles');
const BATCH = 50;
const MAX_ATTEMPTS = 10;

type QueuedFile = { id: number; bucket_id: string; path: string; attempts: number };

/**
 * Deletes the files of messages whose content `purge_deleted_message_content` erased.
 * SQL can't remove the file itself, so it queues the path and a dispatcher that already
 * runs every minute calls this. It never throws: a file left over is tried again.
 */
export async function eraseQueuedFiles(supabase: SupabaseServiceClient): Promise<number> {
  try {
    const { data, error } = await supabase
      .from('storage_purge_queue')
      .select('id, bucket_id, path, attempts')
      .lt('attempts', MAX_ATTEMPTS)
      .order('id', { ascending: true })
      .limit(BATCH)
      .returns<QueuedFile[]>();
    if (error) throw new Error(error.message);
    let erased = 0;
    for (const bucket of new Set((data ?? []).map((file) => file.bucket_id))) {
      const files = data!.filter((file) => file.bucket_id === bucket);
      // Removing a file that is already gone succeeds.
      const removal = await supabase.storage
        .from(bucket)
        .remove(files.map((file) => file.path));
      if (removal.error) {
        logger.warn('Could not erase files', { bucket, error: removal.error.message });
        for (const file of files) {
          await supabase
            .from('storage_purge_queue')
            .update({ attempts: file.attempts + 1 })
            .eq('id', file.id);
        }
        continue;
      }
      const done = await supabase
        .from('storage_purge_queue')
        .delete()
        .in(
          'id',
          files.map((file) => file.id),
        );
      if (done.error) throw new Error(done.error.message);
      erased += files.length;
    }
    return erased;
  } catch (error) {
    logger.warn('Could not work through the file queue', {
      error: error instanceof Error ? error.message : String(error),
    });
    return 0;
  }
}
