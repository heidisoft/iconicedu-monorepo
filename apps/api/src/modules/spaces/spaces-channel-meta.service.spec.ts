import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import {
  SpacesService,
  channelMetaPeople,
  liveSessionFromConfig,
} from './spaces.service';

jest.mock('@iconicedu/api/lib/supabase/session');
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({ loadOrgAccess: jest.fn() }));

function query(result: { data: unknown; error: unknown }) {
  const q: Record<string, jest.Mock> = {};
  for (const name of ['select', 'eq', 'is']) q[name] = jest.fn(() => q);
  q.maybeSingle = jest.fn(async () => result);
  (q as unknown as { then: unknown }).then = (resolve: (v: unknown) => unknown) =>
    resolve(result);
  return q;
}

function serve(primary: unknown, participants: unknown[] = []) {
  const queries = {
    primary: query({ data: primary, error: null }),
    participants: query({ data: participants, error: null }),
  };
  jest.mocked(createSupabaseSessionClient).mockReturnValue({
    from: jest.fn((table: string) =>
      table === 'learning_space_channels' ? queries.primary : queries.participants,
    ),
  } as never);
  return queries;
}

const person = (
  display_name: string,
  kind: string,
  ui_theme_key: string | null = null,
) => ({
  display_name,
  first_name: null,
  last_name: null,
  kind,
  ui_theme_key,
});

describe('SpacesService.channelMeta', () => {
  beforeEach(() => jest.clearAllMocks());

  it('builds the header from the primary classroom, its channel and its people', async () => {
    const queries = serve(
      {
        space: {
          id: 'space-1',
          title: 'Algebra',
          subject: 'Maths',
          icon_key: 'calculator',
          description: 'Weekly',
          deleted_at: null,
        },
        channel: {
          ui_theme_key: 'teal',
          ui_defaults: { messageUiThemeKey: 'classic' },
          live_session_config: {
            enabled: true,
            provider: 'zoom',
            mode: 'video',
            joinUrl: ' https://zoom.example/j/1 ',
          },
        },
      },
      [
        { profile: person('Ms Tia', 'educator', 'rose') },
        { profile: person('Ava', 'child', 'sky') },
        { profile: [person('Ava', 'child', 'sky')] },
      ],
    );

    const meta = await new SpacesService().channelMeta('token', 'channel-1');

    expect(createSupabaseSessionClient).toHaveBeenCalledWith('token');
    expect(queries.primary.eq).toHaveBeenCalledWith('channel_id', 'channel-1');
    expect(queries.primary.eq).toHaveBeenCalledWith('is_primary', true);
    expect(queries.participants.eq).toHaveBeenCalledWith('learning_space_id', 'space-1');
    expect(meta).toEqual({
      title: 'Algebra',
      subtitle: 'Maths',
      iconKey: 'calculator',
      themeKey: 'teal',
      description: 'Weekly',
      messageUiThemeKey: 'classic',
      liveSession: {
        enabled: true,
        provider: 'zoom',
        mode: 'video',
        joinUrl: 'https://zoom.example/j/1',
      },
      studentProfiles: [{ name: 'Ava', themeKey: 'sky' }],
      participantProfiles: [
        { name: 'Ms Tia', kind: 'educator', themeKey: 'rose' },
        { name: 'Ava', kind: 'child', themeKey: 'sky' },
      ],
    });
  });

  it('returns null for a channel the caller cannot see or a deleted classroom', async () => {
    serve(null);
    await expect(new SpacesService().channelMeta('token', 'hidden')).resolves.toBeNull();

    serve({ space: { id: 's', deleted_at: '2026-01-01' }, channel: null });
    await expect(new SpacesService().channelMeta('token', 'gone')).resolves.toBeNull();
  });
});

describe('channel meta helpers', () => {
  it('keeps live sessions that are on with a known provider', () => {
    expect(liveSessionFromConfig(null)).toBeNull();
    expect(liveSessionFromConfig({ enabled: false, provider: 'zoom' })).toBeNull();
    expect(liveSessionFromConfig({ enabled: true, provider: 'skype' })).toBeNull();
    expect(
      liveSessionFromConfig({ enabled: true, provider: 'daily', joinUrl: ' ' }),
    ).toEqual({ enabled: true, provider: 'daily', mode: null, joinUrl: null });
  });

  it('skips unnamed people and unknown kinds, and falls back to first and last name', () => {
    expect(
      channelMetaPeople([
        null,
        person('', 'educator'),
        person('Bot', 'robot'),
        {
          display_name: null,
          first_name: 'Sam',
          last_name: 'Lee',
          kind: 'guardian',
          ui_theme_key: null,
        },
      ]),
    ).toEqual({
      studentProfiles: [],
      participantProfiles: [{ name: 'Sam Lee', kind: 'guardian', themeKey: null }],
    });
  });
});
