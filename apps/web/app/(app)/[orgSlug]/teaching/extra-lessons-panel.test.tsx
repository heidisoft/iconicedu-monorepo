import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  EXTRA_LESSONS_DEFAULTS,
  LESSON_PROPOSAL_COPY,
  type LessonProposalOptionsVM,
  type LessonProposalVM,
} from '@iconicedu/shared-types';

import { ExtraLessonsPanel } from './extra-lessons-panel';

const classroom = {
  enrollmentId: 'e-1',
  classroomId: 'c-1',
  classroomTitle: 'Algebra',
  learnerName: 'Ana',
  allowed: true,
};
const options = (
  over: Partial<LessonProposalOptionsVM> = {},
): LessonProposalOptionsVM => ({
  unavailable: null,
  durationMinutes: 60,
  settings: { ...EXTRA_LESSONS_DEFAULTS, weeklyLimit: 2 },
  options: [
    { startAt: '2027-01-06T10:00:00Z', endAt: '2027-01-06T11:00:00Z', weekUsed: 1 },
    { startAt: '2027-01-07T10:00:00Z', endAt: '2027-01-07T11:00:00Z', weekUsed: 1 },
  ],
  ...over,
});
const sent: LessonProposalVM = {
  proposalId: 'p-1',
  enrollmentId: 'e-1',
  classroomId: 'c-1',
  classroomTitle: 'Algebra',
  learnerName: 'Ana',
  tutorName: 'Tia',
  status: 'awaiting_family',
  note: null,
  paymentOption: 'lesson_credit',
  currency: 'USD',
  createdAt: '2027-01-04T12:00:00Z',
  expiresAt: '2027-01-05T10:00:00Z',
  declineReason: null,
  times: [
    {
      timeId: 't-1',
      startAt: '2027-01-06T10:00:00Z',
      endAt: '2027-01-06T11:00:00Z',
      status: 'proposed',
      priceMinor: null,
    },
  ],
};

beforeEach(() => vi.clearAllMocks());

it('says when the academy has not turned it on for the class', async () => {
  const api = {
    list: vi.fn().mockResolvedValue({
      classrooms: [{ ...classroom, allowed: false }],
      proposals: [],
    }),
    options: vi
      .fn()
      .mockResolvedValue(options({ unavailable: 'not_allowed', options: [] })),
    propose: vi.fn(),
    withdraw: vi.fn(),
  };
  render(<ExtraLessonsPanel api={api} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Propose lessons' }));
  await userEvent.selectOptions(screen.getByRole('combobox'), 'e-1');
  expect(await screen.findAllByText(LESSON_PROPOSAL_COPY.notAllowed)).not.toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Propose' })).toBeDisabled();
});

it('proposes free times up to the weekly limit, then lists and withdraws', async () => {
  const api = {
    list: vi
      .fn()
      .mockResolvedValueOnce({ classrooms: [classroom], proposals: [] })
      .mockResolvedValue({ classrooms: [classroom], proposals: [sent] }),
    options: vi.fn().mockResolvedValue(options()),
    propose: vi.fn().mockResolvedValue(sent),
    withdraw: vi.fn().mockResolvedValue({ ...sent, status: 'withdrawn' }),
  };
  render(<ExtraLessonsPanel api={api} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Propose lessons' }));
  await userEvent.selectOptions(screen.getByRole('combobox'), 'e-1');
  const boxes = await screen.findAllByRole('checkbox');
  await userEvent.click(boxes[0]!);
  // One already used this week, one chosen: the week is full.
  expect(boxes[1]).toBeDisabled();
  await userEvent.type(screen.getByLabelText(/Note for the family/), 'Exam prep');
  await userEvent.click(screen.getByRole('button', { name: 'Propose 1 extra lesson' }));
  await waitFor(() =>
    expect(api.propose).toHaveBeenCalledWith('e-1', {
      startAts: ['2027-01-06T10:00:00Z'],
      note: 'Exam prep',
      operationKey: expect.any(String),
    }),
  );
  expect(await screen.findByText('Sent to the family.')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
  await userEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
  await waitFor(() => expect(api.withdraw).toHaveBeenCalledWith('p-1'));
});
