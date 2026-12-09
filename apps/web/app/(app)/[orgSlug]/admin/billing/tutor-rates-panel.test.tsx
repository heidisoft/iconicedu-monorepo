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
  };
  render(<TutorRatesPanel orgId="org-1" api={api} />);

  expect(await screen.findByText('Sam Tutor: Math')).toBeInTheDocument();
  expect(screen.getByText(/\$45\.00 per lesson from 2027-01-01/)).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Reason'), 'Within band');
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));

  await waitFor(() => expect(api.approve).toHaveBeenCalledWith('rate-1', 'Within band'));
  expect(await screen.findByText(/Approved Sam Tutor's rate/)).toBeInTheDocument();
  expect(await screen.findByText('No tutor rates are waiting.')).toBeInTheDocument();
});

it('names the classroom on a classroom rate', async () => {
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
    approve: vi.fn(),
  };
  render(<TutorRatesPanel orgId="org-1" api={api} />);
  expect(
    await screen.findByText('Sam Tutor: Maya — Algebra (classroom rate)'),
  ).toBeInTheDocument();
});
