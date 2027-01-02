// @vitest-environment jsdom

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { StaffHome, type StaffHomeProps } from './staff-home';

const joinSession = vi.fn();
vi.mock('@iconicedu/web/app/(app)/[orgSlug]/_shared/use-join-upcoming-session', () => ({
  useJoinUpcomingSession: () => ({
    joinSession,
    externalJoinTarget: null,
    closeExternalJoinDialog: vi.fn(),
  }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@iconicedu/web/app/(app)/[orgSlug]/admin/users/invite-dialog', () => ({
  InviteUserDialog: () => <button type="button">Invite Users</button>,
}));

// Stands in for the menu: names each session it is asked for.
const provider = vi.fn();
vi.mock('@iconicedu/web/components/lessons/my-lesson-actions-provider', async () => {
  const { LessonActionsProvider } = await import('@iconicedu/ui-web');
  return {
    MyLessonActionsProvider: ({ children, ...props }: { children: React.ReactNode }) => {
      provider(props);
      return (
        <LessonActionsProvider
          render={({ lessonRef, layout }) =>
            layout === 'menu' ? (
              <button type="button">{`More ${lessonRef}`}</button>
            ) : null
          }
        >
          {children}
        </LessonActionsProvider>
      );
    },
  };
});

const session = (id: string, extra = {}) => ({
  session: { id, label: `Math ${id}`, status: 'scheduled', isLive: false, ...extra },
  channelId: 'channel-1',
  joinHref: '/i/s/channel-1',
  chatHref: '/i/s/channel-1',
  weekBucket: 'today',
  startAt: '2026-12-14T15:00:00Z',
  people: [],
});

const day = (
  label: string,
  joinable: boolean,
  ...items: ReturnType<typeof session>[]
) => ({
  key: label,
  label,
  sessions: items.map((item) => ({
    item,
    startAt: item.startAt,
    day: label,
    time: '9:00 AM',
    people: 'Andrea S with Barbara Y',
    joinable: joinable && item.session.status !== 'cancelled',
  })),
});

const props = (overrides: Partial<StaffHomeProps> = {}): StaffHomeProps => ({
  orgId: 'org-1',
  orgSlug: 'i',
  profileId: 'profile-1',
  heading: { greeting: 'Good morning, Marc', today: 'Monday, December 14' },
  days: [],
  hiddenSessionCount: 0,
  sessionCounts: { today: 1, laterThisWeek: 8, nextWeek: 9 },
  completion: { completed: 12, pending: 3 },
  activeClassrooms: 7,
  people: { students: 5, tutors: 1 },
  attention: [],
  attentionIncomplete: false,
  setup: [],
  shortcuts: [],
  permissions: {
    invite: true,
    createClassroom: true,
    viewAttendance: true,
    manageSessions: true,
  },
  ...overrides,
});

describe('StaffHome', () => {
  beforeEach(() => {
    joinSession.mockReset().mockResolvedValue(undefined);
  });

  it('gives each session that is still on a menu, not live or cancelled ones', () => {
    render(
      <StaffHome
        {...props({
          days: [
            day(
              'Today',
              true,
              session('A', { lessonRef: 'a' }),
              session('B', { lessonRef: 'b', status: 'cancelled' }),
              session('C', { lessonRef: 'c', isLive: true }),
            ),
          ] as never,
        })}
      />,
    );
    expect(
      screen.getAllByRole('button', { name: /^More / }).map((b) => b.textContent),
    ).toEqual(['More a']);
    expect(provider).toHaveBeenCalledWith(
      expect.objectContaining({ orgSlug: 'i', canManageSessions: true }),
    );
  });

  it('links each total and each waiting item to its page', () => {
    render(
      <StaffHome
        {...props({
          attention: [
            {
              kind: 'billing_exceptions',
              count: 2,
              title: 'billing items to resolve',
              description: 'Payments',
              href: '/i/admin/billing/exceptions',
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByRole('link', { name: /Students\s*5\s*with 1 tutor/ }),
    ).toHaveProperty('pathname', '/i/admin/users/students');
    expect(screen.getByRole('link', { name: /2 billing items/ })).toHaveProperty(
      'pathname',
      '/i/admin/billing/exceptions',
    );
    expect(screen.queryByText('Nothing is waiting for you.')).toBeNull();
  });

  it('says all is clear only when everything was checked', () => {
    const { rerender } = render(<StaffHome {...props()} />);
    expect(screen.getByText('Nothing is waiting for you.')).toBeTruthy();
    rerender(<StaffHome {...props({ attentionIncomplete: true })} />);
    expect(screen.queryByText('Nothing is waiting for you.')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('could not be checked');
  });

  it('hides totals and actions the person may not use', () => {
    render(
      <StaffHome
        {...props({
          activeClassrooms: null,
          people: null,
          permissions: { invite: false, createClassroom: false, viewAttendance: false },
        })}
      />,
    );
    expect(screen.queryByText('Active classrooms')).toBeNull();
    expect(screen.queryByText('Students')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Invite Users' })).toBeNull();
    expect(screen.queryByRole('link', { name: /New classroom/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Completed this month/ })).toBeNull();
    expect(screen.getByText('Completed this month')).toBeTruthy();
  });

  it('shows the first steps instead of zeros in a new workspace', () => {
    render(
      <StaffHome
        {...props({
          activeClassrooms: 0,
          setup: [
            {
              id: 'tutor',
              title: 'Invite a tutor',
              description: '',
              href: '/t',
              done: true,
            },
            {
              id: 'classroom',
              title: 'Create a classroom',
              description: '',
              href: '/c',
              done: false,
            },
          ],
        })}
      />,
    );
    expect(screen.getByText('1 of 2 done')).toBeTruthy();
    expect(screen.queryByText('Sessions left today')).toBeNull();
    expect(screen.getByText('No sessions this week or next')).toBeTruthy();
  });

  it('offers Join only on sessions that can be joined', async () => {
    render(
      <StaffHome
        {...props({
          days: [
            day('Today', true, session('A'), session('B', { status: 'cancelled' })),
            day('Tomorrow', false, session('C')),
          ],
        })}
      />,
    );
    const list = within(screen.getByRole('region', { name: 'Upcoming sessions' }));
    expect(list.getAllByRole('button')).toHaveLength(1);
    expect(list.getByText('Cancelled')).toBeTruthy();
    fireEvent.click(list.getByRole('button', { name: 'Join Math A' }));
    await waitFor(() =>
      expect(joinSession).toHaveBeenCalledWith(
        expect.objectContaining({ channelId: 'channel-1' }),
      ),
    );
  });

  it('opens a session’s own meeting link before the classroom’s', async () => {
    render(
      <StaffHome
        {...props({
          days: [
            day('Today', true, session('A', { meetingLink: 'https://meet.test/1' })),
          ],
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Join Math A' }));
    await waitFor(() =>
      expect(joinSession).toHaveBeenCalledWith({ joinHref: 'https://meet.test/1' }),
    );
  });
});
