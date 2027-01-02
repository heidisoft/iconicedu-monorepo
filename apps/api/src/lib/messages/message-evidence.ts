import { InternalServerErrorException } from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import { auditText } from '@iconicedu/api/modules/conversation-audit/conversation-audit.service';
import { TYPE_TABLE } from '@iconicedu/api/modules/messages/messages.service';

/** One message as a report keeps it. Files are paths: links are made when it is read. */
export type MessageEvidence = {
  id: string;
  senderProfileId: string;
  senderName: string;
  createdAt: string;
  text: string | null;
  attachments: Array<{ name: string; path: string }>;
};

export type EvidenceSource = {
  id: string;
  sender_profile_id: string;
  type: string;
  created_at: string;
};

function rowsOf<T>(result: { data: T[] | null; error: { message: string } | null }): T[] {
  if (result.error) throw new InternalServerErrorException(result.error.message);
  return result.data ?? [];
}

/** Copies what these messages say right now. The caller decides which ones may be copied. */
export async function copyMessages(
  supabase: SupabaseServiceClient,
  rows: EvidenceSource[],
): Promise<MessageEvidence[]> {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const payloads = new Map<string, Record<string, unknown>>();
  const filesIn = async (table: 'channel_files' | 'channel_media') =>
    rowsOf(
      await supabase
        .from(table)
        .select('message_id, name, url')
        .in('message_id', ids)
        .returns<Array<{ message_id: string; name: string | null; url: string }>>(),
    );
  const [people, files, media] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, display_name, first_name, last_name')
      .in('id', [...new Set(rows.map((row) => row.sender_profile_id))])
      .returns<
        Array<{
          id: string;
          display_name: string | null;
          first_name: string | null;
          last_name: string | null;
        }>
      >()
      .then(rowsOf),
    filesIn('channel_files'),
    filesIn('channel_media'),
    ...[...new Set(rows.map((row) => row.type))].map(async (type) => {
      const table = TYPE_TABLE[type];
      if (!table) return;
      const found = rowsOf(
        await supabase
          .from(table)
          .select('message_id, payload')
          .in(
            'message_id',
            rows.filter((row) => row.type === type).map((row) => row.id),
          )
          .returns<Array<{ message_id: string; payload: Record<string, unknown> }>>(),
      );
      found.forEach((row) => payloads.set(row.message_id, row.payload));
    }),
  ]);
  const names = new Map(people.map((row) => [row.id, participantDisplayName(row)]));
  return rows.map((row) => {
    const payload = payloads.get(row.id);
    const attachments = [...files, ...media]
      .filter((file) => file.message_id === row.id)
      .map((file) => ({ name: file.name || 'File', path: file.url }));
    const recording = payload?.storagePath ?? payload?.url;
    if (row.type === 'audio-recording' && typeof recording === 'string') {
      attachments.push({ name: 'Voice message', path: recording });
    }
    return {
      id: row.id,
      senderProfileId: row.sender_profile_id,
      senderName: names.get(row.sender_profile_id) ?? 'Someone',
      createdAt: row.created_at,
      text: auditText(payload),
      attachments,
    };
  });
}
