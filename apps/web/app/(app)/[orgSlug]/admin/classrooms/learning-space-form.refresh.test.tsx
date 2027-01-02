import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { LearningSpaceForm } from './learning-space-form';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({ orgSlug: 'acme' }),
  usePathname: () => '/acme/admin/classrooms/room-a',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('@iconicedu/web/components/admin/classroom-meeting-feature-settings', () => ({
  ClassroomMeetingFeatureSettings: () => null,
}));

type Initial = NonNullable<React.ComponentProps<typeof LearningSpaceForm>['initialData']>;

const person = (id: string) => ({
  ids: { id, orgId: 'org-1', accountId: `account-${id}` },
  kind: 'educator',
  profile: { displayName: id, avatar: { url: null, source: 'seed', seed: id } },
  ui: {},
});
const classWith = (...people: string[]) =>
  ({
    ids: { id: 'room-a' },
    basics: { kind: 'one_on_one', title: 'Maths', iconKey: 'book', subject: 'Maths' },
    participants: people.map(person),
    schedules: [],
  }) as unknown as Initial;

afterEach(() => vi.unstubAllGlobals());

it('saves the new tutor after a class change refreshed the page, keeping other edits', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
  vi.stubGlobal('fetch', fetchMock);
  const view = (initialData: Initial) => (
    <LearningSpaceForm orgSlug="acme" mode="edit" initialData={initialData} />
  );
  const { rerender } = render(view(classWith('mia', 'old-tutor')));
  const title = screen.getByRole('textbox', { name: /Title/ });
  await userEvent.type(title, ' club');

  rerender(view(classWith('mia', 'new-tutor')));
  expect(title).toHaveValue('Maths club');
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
  expect(body.payload.basics.title).toBe('Maths club');
  expect(
    body.payload.participants.map((p: { profileId: string }) => p.profileId),
  ).toEqual(['mia', 'new-tutor']);
  expect(body.hasScheduleChanges).toBe(false);
});
