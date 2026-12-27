import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { ClassroomLessonExtras } from '@iconicedu/web/components/lessons/classroom-lesson-extras';
import { formatLessonMoment } from '@iconicedu/web/lib/lessons/lesson-format';
import type { LessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';

const KEY = '2027-01-10T15:00:00.000Z';
const START = '2027-01-18T16:00:00.000Z';
const room = {
  enrollmentId: 'enrollment-1',
  classroomTitle: 'Algebra',
  learnerName: 'Maya',
  status: 'active',
  channelIds: ['channel-1'],
};

function fakeApi(overrides: Record<string, unknown> = {}) {
  return {
    myFamilies: vi.fn().mockResolvedValue({
      families: [
        { familyId: 'family-1', canManageBilling: true },
        { familyId: 'family-2', canManageBilling: false },
      ],
    }),
    summary: vi.fn().mockResolvedValue({
      classrooms: [
        room,
        { ...room, enrollmentId: 'elsewhere', channelIds: ['channel-2'] },
        { ...room, enrollmentId: 'on-pause', status: 'paused' },
      ],
    }),
    makeUps: vi.fn().mockResolvedValue([]),
    extraLessonOptions: vi.fn().mockResolvedValue({ unavailable: null, options: [] }),
    ...overrides,
  };
}

function renderExtras(api: ReturnType<typeof fakeApi>, onChanged = vi.fn()) {
  const element = (version: number) => (
    <ClassroomLessonExtras
      api={api as unknown as LessonsApi}
      channelId="channel-1"
      version={version}
      onChanged={onChanged}
    />
  );
  const view = render(element(0));
  return { ...view, changeLesson: () => view.rerender(element(1)) };
}

it('books an extra lesson on this classroom only, for the family that pays', async () => {
  const api = fakeApi();
  renderExtras(api);
  await userEvent.click(
    await screen.findByRole('button', { name: 'Book an extra lesson' }),
  );
  expect(
    await screen.findByRole('dialog', { name: 'Book an extra lesson' }),
  ).toBeInTheDocument();
  expect(api.extraLessonOptions).toHaveBeenCalledWith('family-1', 'enrollment-1');
  expect(api.summary).toHaveBeenCalledTimes(1);
  expect(api.makeUps).toHaveBeenCalledTimes(1);
});

it('offers the make-up a cancellation earned, and books it (#370)', async () => {
  const api = fakeApi({
    makeUps: vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue([
        {
          occurrenceKey: KEY,
          startAt: KEY,
          endAt: '2027-01-10T16:00:00.000Z',
          makeUpBy: '2027-01-24',
        },
      ]),
    rescheduleOptions: vi
      .fn()
      .mockResolvedValue([{ startAt: START, endAt: '2027-01-18T17:00:00.000Z' }]),
    confirmReschedule: vi.fn().mockResolvedValue({}),
  });
  const onChanged = vi.fn();
  const { changeLesson } = renderExtras(api, onChanged);
  await screen.findByRole('button', { name: 'Book an extra lesson' });
  expect(screen.queryByRole('button', { name: 'Choose a make-up time' })).toBeNull();

  changeLesson();
  await userEvent.click(
    await screen.findByRole('button', { name: 'Choose a make-up time' }),
  );
  expect(screen.getByText(/If you don’t, nothing is charged/)).toBeInTheDocument();
  const dialog = within(await screen.findByRole('dialog'));
  await userEvent.click(
    await dialog.findByRole('button', { name: formatLessonMoment(START) }),
  );
  await userEvent.click(dialog.getByRole('button', { name: 'Confirm new time' }));
  expect(api.confirmReschedule).toHaveBeenCalledWith(
    'family-1',
    'enrollment-1',
    expect.objectContaining({
      occurrenceKey: KEY,
      startAt: START,
      expectedUsesAllowance: false,
    }),
  );
  expect(onChanged).toHaveBeenCalledWith('Lesson rescheduled.');
});

it('still books an extra lesson when make-ups cannot be read', async () => {
  renderExtras(fakeApi({ makeUps: vi.fn().mockRejectedValue(new Error('down')) }));
  expect(
    await screen.findByRole('button', { name: 'Book an extra lesson' }),
  ).toBeInTheDocument();
});

it('shows nothing to people who do not pay for this classroom', async () => {
  const api = fakeApi({ myFamilies: vi.fn().mockResolvedValue({ families: [] }) });
  const { container } = renderExtras(api);
  await vi.waitFor(() => expect(api.myFamilies).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});
