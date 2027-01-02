import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { StudentGradeChangeVM } from '@iconicedu/shared-types';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { GradeChangesPanel } from './grade-changes-panel';

vi.mock('next/navigation', () => ({ useParams: () => ({ orgSlug: 'acme' }) }));

const mia: StudentGradeChangeVM = {
  enrollmentId: 'e-mia',
  classroomId: 'room-mia',
  classroomTitle: 'Mia · Maths',
  learnerName: 'Mia',
  tutorName: 'Ana',
  previousGradeId: 'grade_5',
  gradeId: 'grade_6',
  currency: 'USD',
  currentHourlyMinor: 1200,
  usualHourlyMinor: 1500,
  hasClassPrice: false,
};
const leo = {
  ...mia,
  enrollmentId: 'e-leo',
  learnerName: 'Leo',
  hasClassPrice: true,
};

function open(rows: StudentGradeChangeVM[]) {
  const ops = {
    gradeChanges: vi.fn().mockResolvedValue(rows),
    acceptGradeChanges: vi.fn().mockResolvedValue({
      startsFrom: '2027-01-10',
      startsBy: '2027-01-10',
      changed: 1,
      failed: [{ enrollmentId: 'e-leo', message: 'The grade changed again.' }],
    }),
  };
  render(<GradeChangesPanel ops={ops as unknown as BillingOperationsApi} />);
  return ops;
}

it('uses the new price for every ticked class that can take it', async () => {
  const ops = open([mia, leo]);
  expect(await screen.findByLabelText('Mia: Grade 5 → Grade 6')).toBeChecked();
  expect(
    screen.getAllByText(/Pays \$12\.00 an hour\. The usual price is now \$15\.00/),
  ).toHaveLength(2);
  await userEvent.click(screen.getByRole('button', { name: 'Use the new price (1)' }));
  await waitFor(() =>
    expect(ops.acceptGradeChanges).toHaveBeenCalledWith({
      items: [{ enrollmentId: 'e-mia', gradeId: 'grade_6', choice: 'new' }],
      operationKey: expect.any(String),
    }),
  );
  expect(await screen.findByText(/start on 2027-01-10/)).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('The grade changed again.');
});

it('keeps the price for the ticked classes only', async () => {
  const ops = open([mia, leo]);
  await userEvent.click(await screen.findByLabelText(/^Mia/));
  await userEvent.click(
    screen.getByRole('button', { name: 'Keep the current price (1)' }),
  );
  await waitFor(() =>
    expect(ops.acceptGradeChanges).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [{ enrollmentId: 'e-leo', gradeId: 'grade_6', choice: 'keep' }],
      }),
    ),
  );
});

it('says when there is nothing to decide', async () => {
  open([]);
  expect(
    await screen.findByText('No student’s new grade changes a price.'),
  ).toBeInTheDocument();
});
