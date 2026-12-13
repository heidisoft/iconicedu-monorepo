import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { TutorRatesPanel } from './tutor-rates-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

it('approves a pending tutor rate with a reason and reloads the list', async () => {
  const rate = {
    id: 'rate-1',
    subjectId: 'math',
    subject: 'Math',
    tutorProfileId: 'tutor-1',
    tutorDisplayName: 'Sam Tutor',
    classroomId: null,
    classroom: null,
    currency: 'USD',
    effectiveFrom: '2027-01-01',
    amountMinor: 4500,
    createdAt: '2026-12-06T10:00:00.000Z',
  };
  const api = {
    listPending: vi.fn().mockResolvedValueOnce([rate]).mockResolvedValueOnce([]),
    approve: vi.fn().mockResolvedValue({ status: 'approved' }),
    decline: vi.fn(),
    preview: vi.fn(),
  };
  render(<TutorRatesPanel orgId="org-1" api={api} />);

  expect(await screen.findByText('Sam Tutor: Math')).toBeInTheDocument();
  expect(screen.getByText(/\$45\.00 per lesson from 2027-01-01/)).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText(/^Reason/), 'Within band');
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));

  await waitFor(() => expect(api.approve).toHaveBeenCalledWith('rate-1', 'Within band'));
  expect(await screen.findByText(/Approved Sam Tutor's rate/)).toBeInTheDocument();
  expect(await screen.findByText('No tutor rates are waiting.')).toBeInTheDocument();
});

it('previews what a classroom rate does to the family and says when its start moved', async () => {
  const api = {
    listPending: vi.fn().mockResolvedValue([
      {
        id: 'rate-2',
        subjectId: null,
        subject: null,
        tutorProfileId: 'tutor-1',
        tutorDisplayName: 'Sam Tutor',
        classroomId: 'class-a',
        classroom: 'Maya — Algebra',
        currency: 'USD',
        effectiveFrom: '2027-01-01',
        amountMinor: 5500,
        createdAt: '2026-12-06T10:00:00.000Z',
      },
    ]),
    approve: vi.fn().mockResolvedValue({
      status: 'approved',
      effectiveFrom: '2027-01-12',
      noticeDays: 30,
    }),
    decline: vi.fn(),
    preview: vi.fn().mockResolvedValue({
      currency: 'USD',
      requestedFrom: '2027-01-01',
      change: {
        effectiveFrom: '2027-01-12',
        noticeDays: 30,
        before: { familyMinor: 5000, tutorPayMinor: 4500, marginMinor: 500 },
        after: { familyMinor: 6000, tutorPayMinor: 5500, marginMinor: 500 },
        firstLessonAt: '2027-01-13T17:00:00.000Z',
        billingTimezone: 'UTC',
        blockedBy: null,
      },
    }),
  };
  render(<TutorRatesPanel orgId="org-1" api={api} />);
  expect(
    await screen.findByText('Sam Tutor: Maya — Algebra (classroom rate)'),
  ).toBeInTheDocument();
  expect(await screen.findByText('$50.00 → $60.00')).toBeInTheDocument();
  expect(screen.getByText('$45.00 → $55.00')).toBeInTheDocument();
  expect(screen.getByText('$5.00 (no change)')).toBeInTheDocument();
  expect(
    screen.getByText(/Starts 2027-01-12, not 2027-01-01.*30 days' notice.*Jan 13, 2027/),
  ).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText(/^Reason/), 'Agreed');
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
  expect(
    await screen.findByText(/applies to lessons from 2027-01-12, after 30 days' notice/),
  ).toBeInTheDocument();
});

it('declines a rate with a reason instead of approving it', async () => {
  const api = {
    listPending: vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'rate-1',
          subjectId: 'math',
          subject: 'Math',
          tutorProfileId: 'tutor-1',
          tutorDisplayName: 'Sam Tutor',
          classroomId: null,
          classroom: null,
          currency: 'USD',
          effectiveFrom: '2027-01-01',
          amountMinor: 4500,
          createdAt: '2026-12-06T10:00:00.000Z',
        },
      ])
      .mockResolvedValueOnce([]),
    approve: vi.fn(),
    decline: vi.fn().mockResolvedValue({ status: 'declined' }),
    preview: vi.fn(),
  };
  render(<TutorRatesPanel orgId="org-1" api={api} />);
  await userEvent.type(await screen.findByLabelText(/^Reason/), 'Above our range');
  await userEvent.click(screen.getByRole('button', { name: 'Decline' }));
  await waitFor(() =>
    expect(api.decline).toHaveBeenCalledWith('rate-1', 'Above our range'),
  );
  expect(api.approve).not.toHaveBeenCalled();
  expect(await screen.findByText(/Declined Sam Tutor's rate/)).toBeInTheDocument();
});
