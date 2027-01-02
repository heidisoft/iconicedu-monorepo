import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import type {
  ChannelAttachmentsVM,
  ChannelFileItemVM,
  ChannelFileKind,
  ChannelMediaItemVM,
  RawMessageRow,
} from '@iconicedu/shared-types';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import {
  canReviewRestrictedMessages,
  visibleMessageRows,
} from '@iconicedu/api/modules/messages/messages.service';

const FILES_BUCKET = 'channel-files';
const SIGNED_URL_TTL = 60 * 60;
const LIMIT = 200;

type SessionClient = ReturnType<typeof createSupabaseSessionClient>;
type FileData = {
  id: string;
  org_id: string;
  channel_id: string;
  message_id: string | null;
  sender_profile_id: string | null;
  kind: string | null;
  url: string;
  name: string;
  mime_type: string | null;
  size: number | null;
  tool: string | null;
  created_at: string;
};
type MediaData = {
  id: string;
  org_id: string;
  channel_id: string;
  message_id: string | null;
  sender_profile_id: string | null;
  type: string;
  url: string;
  name: string | null;
  width: number | null;
  height: number | null;
  created_at: string;
};

function check<T>(response: { data: T; error: { message: string } | null }): T {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return response.data;
}

/** A link that works for an hour; an empty one when the file can't be signed. */
async function signed(db: SessionClient, path: string): Promise<string> {
  if (/^https?:\/\//i.test(path)) return path;
  try {
    const { data, error } = await db.storage
      .from(FILES_BUCKET)
      .createSignedUrl(path, SIGNED_URL_TTL);
    return error || !data?.signedUrl ? '' : data.signedUrl;
  } catch {
    return '';
  }
}

/**
 * A channel's files and pictures (ADR-038 phase 5a), in place of the web's and the
 * mobile app's reads. The person's session reads them, so row-level security decides
 * which channels they see; a file sent with a message is shown only to those who may
 * read that message, by the same rule as the message list.
 */
@Injectable()
export class ChannelFilesService {
  /** `GET /channels/:channelId/files`: files and pictures, newest first. */
  async list(
    accessToken: string,
    /** Without `profileId`, messages meant for named people only are left out. */
    input: { orgId: string; channelId: string; profileId?: string },
  ): Promise<ChannelAttachmentsVM> {
    if (!input.orgId || !input.channelId) {
      throw new BadRequestException('orgId and channelId are required');
    }
    const db = createSupabaseSessionClient(accessToken);
    const [files, media] = await Promise.all([
      db
        .from('channel_files')
        .select(
          'id, org_id, channel_id, message_id, sender_profile_id, kind, url, name, mime_type, size, tool, created_at',
        )
        .eq('org_id', input.orgId)
        .eq('channel_id', input.channelId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(LIMIT)
        .returns<FileData[]>(),
      db
        .from('channel_media')
        .select(
          'id, org_id, channel_id, message_id, sender_profile_id, type, url, name, width, height, created_at',
        )
        .eq('org_id', input.orgId)
        .eq('channel_id', input.channelId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(LIMIT)
        .returns<MediaData[]>(),
    ]);
    const fileRows = check(files) ?? [];
    const mediaRows = check(media) ?? [];

    const messageIds = [
      ...new Set(
        [...fileRows, ...mediaRows]
          .map((row) => row.message_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const readable = new Set<string>();
    if (messageIds.length) {
      const [rows, includeRestricted] = await Promise.all([
        db
          .from('messages')
          .select(
            'id, org_id, channel_id, sender_profile_id, visibility_type, visibility_user_ids',
          )
          .eq('org_id', input.orgId)
          .in('id', messageIds)
          .is('deleted_at', null)
          .returns<RawMessageRow[]>(),
        canReviewRestrictedMessages({
          orgId: input.orgId,
          profileId: input.profileId ?? '',
        }),
      ]);
      const visible = await visibleMessageRows(check(rows) ?? [], input.profileId ?? '', {
        includeRestricted,
      });
      visible.forEach((row) => readable.add(row.id));
    }
    const shown = (row: { message_id: string | null }) =>
      !row.message_id || readable.has(row.message_id);

    const shownMedia = mediaRows.filter(shown);
    const items = await Promise.all([
      ...fileRows.filter(shown).map(
        async (row): Promise<ChannelFileItemVM> => ({
          ids: { id: row.id, orgId: row.org_id, channelId: row.channel_id },
          messageId: row.message_id ?? undefined,
          senderId: row.sender_profile_id ?? undefined,
          kind: (row.kind ?? 'file') as ChannelFileKind,
          url: await signed(db, row.url),
          storagePath: row.url,
          name: row.name,
          mimeType: row.mime_type ?? undefined,
          size: row.size ?? undefined,
          tool: (row.tool ?? undefined) as ChannelFileItemVM['tool'],
          createdAt: row.created_at,
        }),
      ),
      ...shownMedia.map(
        async (row): Promise<ChannelFileItemVM> => ({
          ids: { id: row.id, orgId: row.org_id, channelId: row.channel_id },
          messageId: row.message_id ?? undefined,
          senderId: row.sender_profile_id ?? undefined,
          kind: 'file',
          url: await signed(db, row.url),
          storagePath: row.url,
          name: row.name ?? 'Image',
          mimeType: 'image/*',
          createdAt: row.created_at,
        }),
      ),
    ]);
    const newestFirst = (a: { createdAt: string }, b: { createdAt: string }) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    return {
      files: items.sort(newestFirst),
      media: shownMedia
        .map(
          (row): ChannelMediaItemVM => ({
            ids: { id: row.id, orgId: row.org_id, channelId: row.channel_id },
            messageId: row.message_id ?? undefined,
            senderId: row.sender_profile_id ?? undefined,
            type: row.type as ChannelMediaItemVM['type'],
            url: row.url,
            storagePath: row.url,
            name: row.name ?? undefined,
            width: row.width ?? undefined,
            height: row.height ?? undefined,
            createdAt: row.created_at,
          }),
        )
        .sort(newestFirst),
    };
  }
}
