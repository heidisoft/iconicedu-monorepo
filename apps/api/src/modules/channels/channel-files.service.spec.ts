import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/feature-flags';
import { createFakeSupabase } from '../../../test/fake-supabase';
import { ChannelFilesService } from './channel-files.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/feature-flags'),
  evaluateApiBooleanFlag: jest.fn(),
}));

const ORG = 'org-1';
const CHANNEL = 'channel-1';
const ME = 'profile-me';

function message(id: string, visibility: Record<string, unknown> = {}) {
  return {
    id,
    org_id: ORG,
    channel_id: CHANNEL,
    sender_profile_id: 'profile-tutor',
    visibility_type: 'all',
    visibility_user_ids: null,
    deleted_at: null,
    ...visibility,
  };
}

function world() {
  const db = createFakeSupabase({
    channel_files: [
      {
        id: 'file-old',
        org_id: ORG,
        channel_id: CHANNEL,
        message_id: 'msg-public',
        kind: 'file',
        url: `${ORG}/${CHANNEL}/notes.pdf`,
        name: 'notes.pdf',
        mime_type: 'application/pdf',
        size: 1200,
        created_at: '2026-12-01T00:00:00Z',
        deleted_at: null,
      },
      {
        id: 'file-private',
        org_id: ORG,
        channel_id: CHANNEL,
        message_id: 'msg-private',
        kind: 'file',
        url: `${ORG}/${CHANNEL}/private.pdf`,
        name: 'private.pdf',
        created_at: '2026-12-03T00:00:00Z',
        deleted_at: null,
      },
      {
        id: 'file-other-channel',
        org_id: ORG,
        channel_id: 'channel-2',
        kind: 'file',
        url: `${ORG}/channel-2/x.pdf`,
        name: 'x.pdf',
        created_at: '2026-12-04T00:00:00Z',
        deleted_at: null,
      },
    ],
    channel_media: [
      {
        id: 'media-1',
        org_id: ORG,
        channel_id: CHANNEL,
        message_id: null,
        type: 'image',
        url: `${ORG}/${CHANNEL}/photo.png`,
        name: null,
        created_at: '2026-12-02T00:00:00Z',
        deleted_at: null,
      },
    ],
    messages: [
      message('msg-public'),
      message('msg-private', {
        visibility_type: 'specific-users',
        visibility_user_ids: ['profile-someone-else'],
      }),
    ],
    channels: [{ id: CHANNEL, purpose: null }],
  });
  const signed: string[] = [];
  Object.assign(db, {
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string) => {
          signed.push(`${bucket}:${path}`);
          return { data: { signedUrl: `https://signed.example/${path}` }, error: null };
        },
      }),
    },
  });
  return { db, signed };
}

describe('ChannelFilesService', () => {
  const service = new ChannelFilesService();

  beforeEach(() => {
    jest.clearAllMocks();
    (evaluateApiBooleanFlag as jest.Mock).mockResolvedValue(false);
  });

  it('lists a channel’s files and pictures, newest first, with signed links', async () => {
    const { db, signed } = world();
    (createSupabaseSessionClient as jest.Mock).mockReturnValue(db);
    (createSupabaseServiceClient as jest.Mock).mockReturnValue(db);

    const { files, media } = await service.list('token', {
      orgId: ORG,
      channelId: CHANNEL,
      profileId: ME,
    });

    expect(media).toEqual([
      expect.objectContaining({
        ids: { id: 'media-1', orgId: ORG, channelId: CHANNEL },
        type: 'image',
        url: `${ORG}/${CHANNEL}/photo.png`,
        storagePath: `${ORG}/${CHANNEL}/photo.png`,
      }),
    ]);
    expect(files.map((file) => file.ids.id)).toEqual(['media-1', 'file-old']);
    expect(files[1]).toMatchObject({
      kind: 'file',
      name: 'notes.pdf',
      mimeType: 'application/pdf',
      storagePath: `${ORG}/${CHANNEL}/notes.pdf`,
      url: `https://signed.example/${ORG}/${CHANNEL}/notes.pdf`,
    });
    expect(files[0]).toMatchObject({ kind: 'file', name: 'Image', mimeType: 'image/*' });
    expect(signed.every((entry) => entry.startsWith('channel-files:'))).toBe(true);
  });

  it('leaves out the files of messages the person may not read', async () => {
    const { db } = world();
    (createSupabaseSessionClient as jest.Mock).mockReturnValue(db);
    (createSupabaseServiceClient as jest.Mock).mockReturnValue(db);

    const { files } = await service.list('token', {
      orgId: ORG,
      channelId: CHANNEL,
      profileId: ME,
    });
    expect(files.map((file) => file.ids.id)).not.toContain('file-private');
  });

  it('drops a file whose message is gone', async () => {
    const { db } = world();
    db.tables.messages = db.tables.messages!.filter((row) => row.id !== 'msg-public');
    (createSupabaseSessionClient as jest.Mock).mockReturnValue(db);
    (createSupabaseServiceClient as jest.Mock).mockReturnValue(db);

    const { files } = await service.list('token', {
      orgId: ORG,
      channelId: CHANNEL,
      profileId: ME,
    });
    expect(files.map((file) => file.ids.id)).toEqual(['media-1']);
  });

  it('needs the workspace and the channel', async () => {
    await expect(
      service.list('token', { orgId: ORG, channelId: '', profileId: ME }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('without a profile, leaves out files meant for named people', async () => {
    const { db } = world();
    db.tables.messages!.find((row) => row.id === 'msg-private')!.visibility_user_ids = [
      ME,
    ];
    (createSupabaseSessionClient as jest.Mock).mockReturnValue(db);
    (createSupabaseServiceClient as jest.Mock).mockReturnValue(db);

    const { files } = await service.list('token', { orgId: ORG, channelId: CHANNEL });
    expect(files.map((file) => file.ids.id)).toEqual(['media-1', 'file-old']);
  });
});
