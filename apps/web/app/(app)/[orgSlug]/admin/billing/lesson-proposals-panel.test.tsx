import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { StaffLessonProposalsVM } from '@iconicedu/shared-types';

import { LessonProposalsPanel } from './lesson-proposals-panel';

const proposal: StaffLessonProposalsVM['proposals'][number] = {
  proposalId: 'p-1',
  enrollmentId: 'e-1',
  classroomId: 'c-1',
  classroomTitle: 'Algebra',
  learnerName: 'Ana',
  tutorName: 'Tia',
  familyId: 'f-1',
  familyName: 'The Lees',
  status: 'awaiting_staff',
  note: 'Exam next week',
  paymentOption: 'lesson_credit',
  currency: 'USD',
  createdAt: '2027-01-04T12:00:00Z',
  expiresAt: '2027-01-06T10:00:00Z',
  declineReason: null,
  times: [
    {
      timeId: 't-1',
      startAt: '2027-01-07T10:00:00Z',
      endAt: '2027-01-07T11:00:00Z',
      status: 'proposed',
      priceMinor: null,
    },
  ],
};

beforeEach(() => vi.clearAllMocks());

it('approves a proposal, and declines only with a reason', async () => {
  const api = {
    list: vi.fn().mockResolvedValue({ proposals: [proposal], canReview: true }),
    approve: vi.fn().mockResolvedValue({ ...proposal, status: 'awaiting_family' }),
    decline: vi.fn().mockResolvedValue({ ...proposal, status: 'declined' }),
  };
  render(<LessonProposalsPanel orgId="org-1" api={api} />);
  expect(await screen.findByText('Tia → The Lees · Ana')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Decline' })).toBeDisabled();
  await userEvent.type(screen.getByPlaceholderText('Reason, for the tutor'), 'Closed');
  await userEvent.click(screen.getByRole('button', { name: 'Decline' }));
  await waitFor(() => expect(api.decline).toHaveBeenCalledWith('p-1', 'Closed'));
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(api.approve).toHaveBeenCalledWith('p-1'));
});

it('shows staff without day-to-day billing the list only', async () => {
  const api = {
    list: vi.fn().mockResolvedValue({ proposals: [proposal], canReview: false }),
    approve: vi.fn(),
    decline: vi.fn(),
  };
  render(<LessonProposalsPanel orgId="org-1" api={api} />);
  expect(await screen.findByText('Exam next week', { exact: false })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
});
