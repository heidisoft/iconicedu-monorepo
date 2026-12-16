// @vitest-environment jsdom

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { UserProfileVM } from '@iconicedu/shared-types';

import type { DashboardHomeInfographicMetrics } from '@iconicedu/web/lib/dashboard/home-infographic-metrics';
import { MemberHomeContent } from './member-home-content';

const joinSession = vi.fn();
vi.mock('@iconicedu/web/app/(app)/[orgSlug]/_shared/use-join-upcoming-session', () => ({
  useJoinUpcomingSession: () => ({
    joinSession,
    externalJoinTarget: null,
    closeExternalJoinDialog: vi.fn(),
  }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
// Stands in for the lesson list: only lesson `ref-mine` belongs to the viewer.
vi.mock('@iconicedu/web/components/lessons/my-lesson-actions-provider', async () => {
  const { LessonActionsProvider } = await import('@iconicedu/ui-web');
  return {
    MyLessonActionsProvider: ({ children }: { children: React.ReactNode }) => (
      <LessonActionsProvider
        render={({ lessonRef, layout }) =>
          lessonRef === 'ref-mine' ? (
            <button type="button">{`Reschedule (${layout})`}</button>
          ) : null
        }
      >
        {children}
      </LessonActionsProvider>
    ),
  };
});

const NOW = new Date('2026-12-14T15:00:00Z');
const inMinutes = (minutes: number) =>
  new Date(NOW.getTime() + minutes * 60_000).toISOString();

const item = (id: string, minutes: number, session = {}) => ({
  session: {
    id,
    label: `Math ${id}`,
    status: 'scheduled',
    endAt: inMinutes(minutes + 60),
    ...session,
  },
  channelId: `channel-${id}`,
  joinHref: `/i/s/${id}`,
  chatHref: `/i/s/${id}`,
  weekBucket: 'today',
  startAt: inMinutes(minutes),
  people: [
    { id: 'child-1', name: 'Andrea S', role: 'child' },
    { id: 'tutor-1', name: 'Barbara Y', role: 'educator' },
  ],
});

function renderHome({
  kind = 'guardian',
  items = [] as ReturnType<typeof item>[],
  children = [
    { ids: { id: 'child-1' }, profile: { firstName: 'Andrea' } },
    { ids: { id: 'child-2' }, profile: { firstName: 'Kayla' } },
  ],
  isOrgAdmin = false,
} = {}) {
  const metrics = {
    upcomingSessionsPage: {
      today: { items },
      thisWeek: { items: [] },
      nextWeek: { items: [] },
    },
    sessionCompletionSummary: { completed: 12, pending: 0 },
    completedSessionsPending: [],
    metricsByRole: { tutors: { activeSubjectsCount: 3 } },
  } as unknown as DashboardHomeInfographicMetrics;
  const profile = {
    kind,
    ids: { id: 'profile-1' },
    profile: { firstName: 'Lura', displayName: 'Lura H' },
    prefs: { timezone: 'America/New_York' },
    children: { items: children },
  } as unknown as UserProfileVM;
  return render(
    <MemberHomeContent
      orgId="org-1"
      orgSlug="i"
      profile={profile}
      metrics={metrics}
      isOrgAdmin={isOrgAdmin}
      now={NOW}
    />,
  );
}

const nextCard = (name: string) => within(screen.getByRole('region', { name }));

describe('MemberHome', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] });
    joinSession.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('puts the next session that is still on first and joins it', async () => {
    renderHome({ items: [item('A', 10, { status: 'cancelled' }), item('B', 25)] });
    const card = nextCard('Math B');
    expect(card.getByText('Today at 10:25 AM')).toBeTruthy();
    expect(card.getByText('Starts in 25 min')).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Join session' }));
    await waitFor(() =>
      expect(joinSession).toHaveBeenCalledWith(
        expect.objectContaining({ channelId: 'channel-B' }),
      ),
    );
    const rest = within(screen.getByRole('region', { name: 'After that' }));
    expect(rest.getByText('Cancelled')).toBeTruthy();
    expect(rest.queryByText('Math B')).toBeNull();
  });

  it('offers parents and tutors Reschedule and Cancel on their own lessons', () => {
    renderHome({
      items: [
        item('A', 30, { lessonRef: 'ref-mine' }),
        item('B', 90, { lessonRef: 'ref-mine' }),
        item('C', 120, { lessonRef: 'ref-other' }),
        item('D', 150, { lessonRef: 'ref-mine', status: 'cancelled' }),
      ],
    });
    // The next session has the larger block; later ones a row of small buttons.
    expect(
      nextCard('Math A').getByRole('button', { name: 'Reschedule (dialog)' }),
    ).toBeTruthy();
    const rest = within(screen.getByRole('region', { name: 'After that' }));
    // Only B: C is someone else's lesson and D is already cancelled.
    expect(rest.getAllByRole('button', { name: 'Reschedule (card)' })).toHaveLength(1);
  });

  it('gives students no lesson changes', () => {
    renderHome({ kind: 'child', items: [item('A', 30, { lessonRef: 'ref-mine' })] });
    expect(screen.queryByRole('button', { name: /^Reschedule/ })).toBeNull();
  });

  it('changes to “Happening now” while the page is open', () => {
    renderHome({ items: [item('A', 1)] });
    expect(screen.getByText('Starts in 1 min')).toBeTruthy();
    act(() => vi.advanceTimersByTime(90_000));
    expect(screen.getByText('Happening now')).toBeTruthy();
  });

  it('says when joining opens for a session further away', () => {
    renderHome({ items: [item('A', 3 * 24 * 60)] });
    const card = nextCard('Math A');
    expect(card.queryByRole('button', { name: 'Join session' })).toBeNull();
    expect(card.getByText('You can join from 24 hours before.')).toBeTruthy();
    expect(card.queryByText(/Starts in/)).toBeNull();
    expect(screen.getByText('Nothing else this week or next.')).toBeTruthy();
  });

  it('offers a parent to book for the child with nothing booked', () => {
    renderHome({ items: [item('A', 25)] });
    const list = within(screen.getByRole('region', { name: 'Your children' }));
    expect(list.getByText('Next: Today at 10:25 AM')).toBeTruthy();
    expect(list.getAllByRole('link')).toHaveLength(1);
    expect(
      list.getByRole('link', { name: 'Book a class for Kayla' }).getAttribute('href'),
    ).toBe('/i/book');
  });

  it('opens the family settings for a parent without children', () => {
    const opened = vi.fn();
    window.addEventListener('iconicedu:open-user-settings', opened);
    renderHome({ children: [] });
    expect(screen.getByText('No sessions this week or next')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add a child' }));
    expect((opened.mock.calls[0]![0] as CustomEvent).detail).toEqual({ tab: 'family' });
    window.removeEventListener('iconicedu:open-user-settings', opened);
  });

  it('shows tutors their students and keeps family parts out', () => {
    renderHome({ kind: 'educator', isOrgAdmin: true });
    expect(screen.getByText('Active students')).toBeTruthy();
    expect(screen.getByText('Completed this month, whole academy')).toBeTruthy();
    expect(screen.queryByText('Your children')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Book a class' })).toBeNull();
  });

  it('keeps booking and billing out of a student’s page', () => {
    renderHome({ kind: 'child', items: [item('A', 25)] });
    expect(nextCard('Math A').getByText('with Barbara Y')).toBeTruthy();
    expect(screen.queryByText('Your children')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Book a class' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Billing' })).toBeNull();
  });
});
