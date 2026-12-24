import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  emptyLessonTallyCounts,
  type LessonTallyClassroomVM,
  type LessonTallyVM,
} from '@iconicedu/shared-types';
import { LessonTallyCard } from './lesson-tally-card';

function classroom(overrides: Partial<LessonTallyClassroomVM>): LessonTallyClassroomVM {
  const counts = emptyLessonTallyCounts();
  counts.planned.regular = 4;
  counts.cancelled.tutor = 1;
  return {
    enrollmentId: 'enrollment-1',
    classroomId: 'classroom-1',
    role: 'tutor',
    familyId: 'family-1',
    title: 'Algebra with Sam',
    subject: 'Algebra',
    learnerName: 'Sam',
    tutorName: 'Ada',
    timezone: 'UTC',
    counts,
    lessons: [
      {
        scheduleId: 's',
        occurrenceKey: '2026-12-01T15:00:00.000Z',
        startAt: '2026-12-01T15:00:00.000Z',
        endAt: '2026-12-01T16:00:00.000Z',
        buckets: ['planned.regular'],
      },
      {
        scheduleId: 's',
        occurrenceKey: '2026-12-08T15:00:00.000Z',
        startAt: '2026-12-08T15:00:00.000Z',
        endAt: '2026-12-08T16:00:00.000Z',
        buckets: ['cancelled.tutor'],
      },
    ],
    ...overrides,
  };
}

function tally(classrooms: LessonTallyClassroomVM[]) {
  return vi.fn(
    async ({ from, to }: { from: string; to: string }): Promise<LessonTallyVM> => ({
      from,
      to,
      classrooms,
      total: emptyLessonTallyCounts(),
    }),
  );
}

describe('LessonTallyCard', () => {
  it('shows each classroom’s counts and opens the lessons behind a number', async () => {
    const load = tally([classroom({})]);
    render(<LessonTallyCard load={load} />);
    const section = await screen.findByRole('region', { name: 'Algebra with Sam' });
    expect(within(section).getByText('Sam · Ada')).toBeInTheDocument();
    expect(within(section).queryByText('Moved')).not.toBeInTheDocument();

    await userEvent.click(
      within(section).getByRole('button', { name: /Cancelled by the tutor/ }),
    );
    const list = within(section).getByRole('list', { name: 'Cancelled by the tutor' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(list).toHaveTextContent('8');
  });

  it('shows only the classrooms this place is for', async () => {
    const load = tally([
      classroom({}),
      classroom({ enrollmentId: 'enrollment-2', role: 'family', title: 'Art with Mo' }),
    ]);
    render(<LessonTallyCard load={load} include={(row) => row.role === 'family'} />);
    expect(
      await screen.findByRole('region', { name: 'Art with Mo' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Algebra with Sam' }),
    ).not.toBeInTheDocument();
  });

  it('moves between months', async () => {
    const load = tally([]);
    render(<LessonTallyCard load={load} />);
    await screen.findByText('No lessons this month.');
    const first = load.mock.calls[0]![0];
    await userEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    const previous = load.mock.calls[1]![0];
    expect(previous.to).toBe(first.from);
  });

  it('offers to try again when counts can’t load', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('Network down'));
    load.mockImplementation(tally([]));
    render(<LessonTallyCard load={load} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No lessons this month.')).toBeInTheDocument();
  });
});
