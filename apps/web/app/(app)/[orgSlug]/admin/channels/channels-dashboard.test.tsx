import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { clearAdminListPageCache } from '@iconicedu/web/components/admin/use-admin-list-page';

import { ChannelsDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-dashboard';
import type { AdminChannelListRow as AdminChannelRow } from '@iconicedu/shared-types';

// The list loads from apps/api; participants and creation still use web routes.
const apiGet = vi.fn();
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get: apiGet }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const ORG_ID = '00000000-0000-4000-8000-000000000001';

/** Answers the list request; `pick` chooses rows from the query params. */
function serveList(pick: (params: Record<string, string>) => AdminChannelRow[]) {
  apiGet.mockImplementation(async (_path: string, params: Record<string, string>) => {
    const rows = pick(params);
    return { rows, total: rows.length, page: 1, pageSize: 10, pageCount: 1 };
  });
}

const listCalls = () =>
  apiGet.mock.calls.map(([path, params]) => ({
    path: path as string,
    params: params as Record<string, string>,
  }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/iconic-academy/admin/channels',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}
if (!Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = () => undefined;
}
if (!Element.prototype.releasePointerCapture) {
  Element.prototype.releasePointerCapture = () => undefined;
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => undefined;
}

const makeRow = (overrides: Partial<AdminChannelRow>): AdminChannelRow => ({
  id: 'channel-1',
  org_id: 'org-1',
  kind: 'channel',
  topic: 'General',
  icon_key: null,
  description: null,
  visibility: 'private',
  purpose: 'general',
  status: 'active',
  dm_key: null,
  posting_policy_kind: 'members-only',
  allow_threads: true,
  allow_reactions: true,
  primary_entity_kind: null,
  primary_entity_id: null,
  created_by_profile_id: null,
  created_at: '2025-01-01T00:00:00.000Z',
  archived_at: null,
  created_by: null,
  updated_at: '2025-01-01T00:00:00.000Z',
  updated_by: null,
  deleted_at: null,
  deleted_by: null,
  participantCount: 2,
  participantDetails: [],
  ...overrides,
});

function makeParticipantsResponse(
  data: Array<{
    ids: { id: string };
    profile: { displayName: string };
  }> = [],
) {
  return { ok: true, json: async () => ({ data }) } as Response;
}

describe('ChannelsDashboard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    apiGet.mockReset();
    clearAdminListPageCache();
  });

  it('shows rows returned from the list API', async () => {
    const rows = [
      makeRow({ topic: 'General' }),
      makeRow({ id: 'channel-2', topic: 'Algebra' }),
    ];
    serveList(() => rows);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(makeParticipantsResponse());

    render(<ChannelsDashboard orgSlug="iconic-academy" orgId={ORG_ID} />);

    await waitFor(() => {
      expect(screen.getByText('General')).toBeInTheDocument();
      expect(screen.getByText('Algebra')).toBeInTheDocument();
    });
    expect(listCalls()[0]).toEqual({
      path: `/admin/channels/${ORG_ID}`,
      params: { page: '1' },
    });
  });

  it('shows empty state when no rows returned', async () => {
    serveList(() => []);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(makeParticipantsResponse());

    render(<ChannelsDashboard orgSlug="iconic-academy" orgId={ORG_ID} />);

    await waitFor(() => {
      expect(screen.getByText('No channels found.')).toBeInTheDocument();
    });
  });

  it('filters channels by the selected participant', async () => {
    const rows = [
      makeRow({ id: 'channel-1', topic: 'General' }),
      makeRow({ id: 'channel-2', topic: 'Algebra' }),
    ];
    serveList((params) => (params.participantId === 'profile-2' ? [rows[1]] : rows));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeParticipantsResponse([
        { ids: { id: 'profile-2' }, profile: { displayName: 'Maya Chen' } },
      ]),
    );

    const user = userEvent.setup();
    render(<ChannelsDashboard orgSlug="iconic-academy" orgId={ORG_ID} />);

    await waitFor(() => expect(screen.getByText('General')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    await user.click(
      await screen.findByRole('combobox', { name: 'Filter by participant' }),
    );
    await user.type(screen.getByPlaceholderText('Search participants...'), 'maya');
    await user.click(await screen.findByRole('option', { name: 'Maya Chen' }));

    await waitFor(() => {
      expect(listCalls().some(({ params }) => params.participantId === 'profile-2')).toBe(
        true,
      );
    });
  });

  it('submits the selected channel icon in the payload', async () => {
    serveList(() => [makeRow({ topic: 'General' })]);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/admin/channels/create')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true }),
        } as Response);
      }
      return Promise.resolve(makeParticipantsResponse());
    });

    const user = userEvent.setup();
    render(<ChannelsDashboard orgSlug="iconic-academy" orgId={ORG_ID} />);

    await waitFor(() => expect(screen.getByText('General')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /add new/i }));

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Parent Lounge');
    const iconTrigger = within(dialog).getByLabelText('Icon');
    await user.click(iconTrigger);
    const listbox = await screen.findByRole('listbox');
    await user.click(within(listbox).getByRole('option', { name: 'Support' }));
    await waitFor(() => {
      expect(within(dialog).getByLabelText('Icon')).toHaveTextContent('Support');
    });
    await user.click(within(dialog).getByRole('button', { name: 'Create channel' }));

    const createCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes('/api/admin/channels/create'),
    );
    expect(createCall).toBeDefined();
    expect(JSON.parse(String(createCall?.[1]?.body))).toMatchObject({
      basics: { topic: 'Parent Lounge', iconKey: 'life-buoy' },
    });
  }, 15000);

  it('opens a type view with that type fixed in the list request', async () => {
    serveList(() => [makeRow({ topic: 'Maya & Leo' })]);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(makeParticipantsResponse());

    render(<ChannelsDashboard orgSlug="iconic-academy" orgId={ORG_ID} view="dms" />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Direct messages' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(listCalls()[0]?.params.kind).toBe('dm'));
  });

  it('opens a purpose view with the purpose fixed and the Purpose filter hidden', async () => {
    serveList(() => []);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(makeParticipantsResponse());
    const user = userEvent.setup();

    render(
      <ChannelsDashboard orgSlug="iconic-academy" orgId={ORG_ID} view="classrooms" />,
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Classroom channels' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(listCalls()[0]?.params.purpose).toBe('learning-space'));
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    expect(screen.queryByText('Purpose')).toBeNull();
    expect(screen.getByText('Status')).toBeInTheDocument();
  });
});
