import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LessonActionsSlot } from '@iconicedu/ui-web';
import type { MyLessonVM } from '@iconicedu/shared-types';

import { MyLessonActionsProvider } from '@iconicedu/web/components/lessons/my-lesson-actions-provider';
import type { LessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const cancelAction = vi.hoisted(() => vi.fn());
vi.mock('@iconicedu/web/app/actions/cancel-class-schedule-session', () => ({
  cancelClassScheduleSessionAction: cancelAction,
}));
vi.mock('@iconicedu/web/app/actions/split-class-schedule-session', () => ({
  splitClassScheduleSessionAction: vi.fn(),
}));
vi.mock('@iconicedu/web/app/actions/update-class-schedule-session', () => ({
  updateClassScheduleSessionAction: vi.fn(),
}));

const KEY = '2027-01-10T15:00:00.000Z';

describe('MyLessonActionsProvider', () => {
  it('links to the classroom only from the signed-in person’s own lessons', async () => {
    const lesson = {
      role: 'family',
      enrollmentId: 'enrollment-1',
      familyId: 'family-1',
      classroomChannelId: 'channel-1',
      classroomTitle: 'Algebra with Sam',
      scheduleId: 'schedule-1',
      // The API's Postgres-style instant matches the calendar's ISO one.
      occurrenceKey: '2027-01-10T15:00:00+00:00',
      startAt: KEY,
      endAt: '2027-01-10T16:00:00.000Z',
      canReschedule: true,
      canCancel: true,
    } as MyLessonVM;
    const api = {
      myLessons: vi.fn().mockResolvedValue({ lessons: [lesson], until: '' }),
    } as unknown as LessonsApi;
    render(
      <MyLessonActionsProvider orgId="org-1" orgSlug="iconic" api={api}>
        <LessonActionsSlot lessonRef={`schedule-1|${Date.parse(KEY)}`} layout="dialog" />
        <LessonActionsSlot lessonRef={`schedule-2|${Date.parse(KEY)}`} layout="dialog" />
      </MyLessonActionsProvider>,
    );
    expect(
      await screen.findByRole('link', {
        name: 'Change Algebra with Sam in its classroom',
      }),
    ).toHaveAttribute('href', '/iconic/s/channel-1#sessions');
    expect(screen.getAllByRole('link')).toHaveLength(1);
    // Lessons change in the classroom, nowhere else (ADR-041).
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows no actions when the lessons cannot be read', async () => {
    const api = {
      myLessons: vi.fn().mockRejectedValue(new Error('Forbidden')),
    } as unknown as LessonsApi;
    const { container } = render(
      <MyLessonActionsProvider orgId="org-1" orgSlug="iconic" api={api}>
        <LessonActionsSlot lessonRef={`schedule-1|${Date.parse(KEY)}`} layout="menu" />
      </MyLessonActionsProvider>,
    );
    await vi.waitFor(() => expect(api.myLessons).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  const mine = (extra: Partial<MyLessonVM> = {}) =>
    ({
      role: 'family',
      enrollmentId: 'enrollment-1',
      familyId: 'family-1',
      classroomId: 'classroom-1',
      classroomChannelId: 'channel-1',
      classroomTitle: 'Algebra with Sam',
      scheduleId: 'schedule-1',
      occurrenceKey: KEY,
      startAt: KEY,
      endAt: '2027-01-10T16:00:00.000Z',
      canReschedule: true,
      canCancel: true,
      ...extra,
    }) as MyLessonVM;
  const staffSession = {
    scheduleId: 'schedule-2',
    occurrenceKey: KEY,
    title: 'Chemistry with Ana',
    startAt: KEY,
    endAt: '2027-01-10T16:00:00.000Z',
    originalEndAt: '2027-01-10T16:00:00.000Z',
    timezone: 'UTC',
    classroomId: 'classroom-2',
    recurring: true,
    simpleWeekly: true,
    booking: null as unknown,
  };
  function renderTiles(
    lessons: MyLessonVM[],
    {
      canManageSessions = false,
      booking = null as unknown,
      classroomChannelId = null as string | null,
    } = {},
  ) {
    const api = {
      myLessons: vi.fn().mockResolvedValue({ lessons, until: '' }),
      staffSession: vi.fn().mockResolvedValue({ ...staffSession, booking }),
      staffCancel: vi.fn().mockResolvedValue({ billable: false }),
    };
    render(
      <MyLessonActionsProvider
        orgId="org-1"
        orgSlug="iconic"
        classroomChannelId={classroomChannelId}
        canManageSessions={canManageSessions}
        timeZone="America/New_York"
        api={api as unknown as LessonsApi}
      >
        {['schedule-1', 'schedule-2'].map((id) => (
          <div key={id}>
            <LessonActionsSlot lessonRef={`${id}|${Date.parse(KEY)}`} layout="notice" />
            <LessonActionsSlot
              lessonRef={`${id}|${Date.parse(KEY)}`}
              layout="menu"
              startAt="2027-01-12T02:00:00.000Z"
            />
          </div>
        ))}
      </MyLessonActionsProvider>,
    );
    return api;
  }
  const openMenu = async (name: string) =>
    fireEvent.keyDown(await screen.findByRole('button', { name }), { key: 'Enter' });
  const itemNames = async () =>
    (await screen.findAllByRole('menuitem')).map((entry) => entry.textContent);

  const IN_CLASSROOM = { classroomChannelId: 'channel-1' };

  it('gives families and tutors a menu on their own lessons only', async () => {
    renderTiles([mine()], IN_CLASSROOM);
    await openMenu('More for Algebra with Sam');
    expect(await itemNames()).toEqual([
      'Reschedule',
      'Cancel lesson',
      'Open in calendar',
    ]);
    // The day the lesson is on now, in the viewer's time zone.
    expect(screen.getByRole('menuitem', { name: 'Open in calendar' })).toHaveAttribute(
      'href',
      '/iconic/class-schedule?view=day&date=2027-01-11',
    );
    expect(screen.queryByRole('button', { name: 'More for this session' })).toBeNull();
  });

  it('says why a lesson that was already moved cannot move again', async () => {
    renderTiles([mine({ canReschedule: false })], IN_CLASSROOM);
    await openMenu('More for Algebra with Sam');
    expect(
      await screen.findByRole('menuitem', {
        name: /Reschedule.*already been moved once/,
      }),
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('leaves out what the academy handles for a tutor, and says who to ask', async () => {
    renderTiles(
      [mine({ role: 'tutor', canCancel: false, academyHandles: ['cancel'] })],
      IN_CLASSROOM,
    );
    await openMenu('More for Algebra with Sam');
    expect(await itemNames()).toEqual(['Reschedule', 'Open in calendar']);
    expect(
      screen.getByText('Your academy cancels these lessons. Message them to cancel one.'),
    ).toBeInTheDocument();
  });

  it.each(['family', 'tutor'] as const)(
    'outside the classroom, sends a %s there to change a lesson (ADR-041)',
    async (role) => {
      renderTiles([mine({ role })]);
      await openMenu('More for Algebra with Sam');
      expect(await itemNames()).toEqual(['Change in classroom', 'Open in calendar']);
      expect(
        screen.getByRole('menuitem', { name: 'Change in classroom' }),
      ).toHaveAttribute('href', '/iconic/s/channel-1#sessions');
    },
  );

  it('tells a tutor whose academy makes every change who to ask', async () => {
    renderTiles([mine({ role: 'tutor', academyHandles: ['move', 'cancel'] })]);
    await openMenu('More for Algebra with Sam');
    expect(await itemNames()).toEqual(['Open in calendar']);
    expect(screen.getByText(/Message them to change one/)).toBeInTheDocument();
  });

  it('says a tutor moved the lesson, with the way to answer', async () => {
    renderTiles([mine({ freeAfterTutorMove: true })]);
    expect(
      await screen.findByRole('link', {
        name: 'Change Algebra with Sam in its classroom',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pick another time' })).toBeNull();
  });

  it('keeps every change where they are for staff, even on their own lessons', async () => {
    renderTiles([mine({ role: 'tutor' })], { canManageSessions: true });
    expect(
      await screen.findAllByRole('button', { name: 'More for this session' }),
    ).toHaveLength(2);
  });

  it('gives staff a menu on every session, with the schedule editor', async () => {
    const api = renderTiles([], { canManageSessions: true });
    const [, second] = await screen.findAllByRole('button', {
      name: 'More for this session',
    });
    expect(api.staffSession).not.toHaveBeenCalled();
    fireEvent.keyDown(second!, { key: 'Enter' });
    await waitFor(() =>
      expect(
        screen.getByRole('menuitem', { name: 'Edit full schedule' }),
      ).toHaveAttribute('href', '/iconic/admin/classrooms/classroom-2'),
    );
    expect(await itemNames()).toEqual([
      'Reschedule',
      'Cancel session',
      'Open in calendar',
      'Edit full schedule',
    ]);
    expect(api.staffSession).toHaveBeenCalledWith('schedule-2', KEY);
  });

  it('cancels a booked lesson through its booking, not the calendar', async () => {
    const api = renderTiles([], {
      canManageSessions: true,
      booking: {
        enrollmentId: 'enrollment-2',
        canCancel: true,
        familyCancellation: { billable: true, coveredByAllowance: false },
      },
    });
    const [, second] = await screen.findAllByRole('button', {
      name: 'More for this session',
    });
    fireEvent.keyDown(second!, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Cancel session' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'The tutor cancelled' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Ill today' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm cancel' }));
    await waitFor(() =>
      expect(api.staffCancel).toHaveBeenCalledWith('enrollment-2', {
        occurrenceKey: KEY,
        cancelledBy: 'tutor',
        reason: 'Ill today',
        operationKey: expect.any(String),
      }),
    );
    expect(cancelAction).not.toHaveBeenCalled();
  });

  it('opens the same edit window as the calendar', async () => {
    renderTiles([], { canManageSessions: true });
    const [, second] = await screen.findAllByRole('button', {
      name: 'More for this session',
    });
    fireEvent.keyDown(second!, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Reschedule' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(/session/i);
  });
});
