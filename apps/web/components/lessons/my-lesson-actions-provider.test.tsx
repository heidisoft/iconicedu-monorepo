import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LessonActionsSlot } from '@iconicedu/ui-web';
import type { MyLessonVM } from '@iconicedu/shared-types';

import { MyLessonActionsProvider } from '@iconicedu/web/components/lessons/my-lesson-actions-provider';
import type { LessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const KEY = '2027-01-10T15:00:00.000Z';

describe('MyLessonActionsProvider', () => {
  it('adds actions only to the signed-in person’s own lessons', async () => {
    const lesson = {
      role: 'family',
      enrollmentId: 'enrollment-1',
      familyId: 'family-1',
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
      <MyLessonActionsProvider orgId="org-1" api={api}>
        <LessonActionsSlot lessonRef={`schedule-1|${Date.parse(KEY)}`} layout="card" />
        <LessonActionsSlot lessonRef={`schedule-2|${Date.parse(KEY)}`} layout="card" />
      </MyLessonActionsProvider>,
    );
    expect(
      await screen.findByRole('group', { name: 'Change Algebra with Sam' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('group', { name: /^Change / })).toHaveLength(1);
  });

  it('shows no actions when the lessons cannot be read', async () => {
    const api = {
      myLessons: vi.fn().mockRejectedValue(new Error('Forbidden')),
    } as unknown as LessonsApi;
    const { container } = render(
      <MyLessonActionsProvider orgId="org-1" api={api}>
        <LessonActionsSlot lessonRef={`schedule-1|${Date.parse(KEY)}`} layout="card" />
      </MyLessonActionsProvider>,
    );
    await vi.waitFor(() => expect(api.myLessons).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
