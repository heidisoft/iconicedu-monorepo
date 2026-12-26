import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FamilyStatementVM } from '@iconicedu/shared-types';
import { FamilyStatementCard, lastClosedMonth } from './family-statement-card';

const downloadFile = vi.fn();
vi.mock('@iconicedu/web/lib/billing/billing-staff-area.api', () => ({
  downloadFile: (...args: unknown[]) => downloadFile(...args),
}));

const statement: FamilyStatementVM = {
  familyId: 'family-1',
  familyName: 'Rivera',
  currency: 'USD',
  month: '2026-11',
  nextMonth: '2026-12',
  learners: [
    {
      learnerProfileId: 'maya',
      learnerName: 'Maya',
      classrooms: [
        {
          enrollmentId: 'e1',
          classroomId: 'c1',
          classroomTitle: 'Algebra',
          paymentOption: 'lesson_credit',
          status: 'active',
          billedMinor: 0,
          billedLessonCount: 0,
          topUpMinor: 16_000,
          topUpLessonCount: 4,
          reservedCreditMinor: 0,
        },
      ],
    },
  ],
  openItems: [
    {
      kind: 'document',
      id: 'doc-1',
      outstandingMinor: 16_000,
      dueDate: '2026-12-01',
      description: 'December top-up',
    },
  ],
  totalDueMinor: 16_000,
  creditAvailableMinor: 0,
  nextDueDate: '2026-12-01',
  gracePeriodDays: 7,
  graceEndsOn: '2026-12-08',
  firstOfMonthLessons: [],
  whileUnpaid: ['Maya can keep joining until Tue 9 Dec. Add credit any time.'],
};

describe('FamilyStatementCard (REQ-011)', () => {
  it('defaults to the month that just closed', () => {
    expect(lastClosedMonth(new Date('2026-12-08T10:00:00Z'))).toBe('2026-11');
    expect(lastClosedMonth(new Date('2027-01-02T10:00:00Z'))).toBe('2026-12');
  });

  it('shows each learner’s classrooms and the open items, and downloads the PDF', async () => {
    const load = vi.fn().mockResolvedValue(statement);
    const pdf = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    const download = vi.fn().mockResolvedValue(pdf);
    render(
      <FamilyStatementCard
        load={load}
        download={download}
        familyId="family-1"
        currency="USD"
        initialMonth="2026-11"
      />,
    );
    expect(await screen.findByText('Maya')).toBeTruthy();
    expect(screen.getByText(/Algebra · December 2026 top-up \(4 lessons\)/)).toBeTruthy();
    expect(screen.getByText(/December top-up, due 2026-12-01/)).toBeTruthy();
    expect(load).toHaveBeenCalledWith('family-1', 'USD', '2026-11');

    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() =>
      expect(downloadFile).toHaveBeenCalledWith(pdf, 'family-statement-2026-11-usd.pdf'),
    );
    expect(download).toHaveBeenCalledWith('family-1', 'USD', '2026-11');
  });

  it('loads another month when the family picks one', async () => {
    const load = vi.fn().mockResolvedValue(statement);
    render(
      <FamilyStatementCard
        load={load}
        familyId="family-1"
        currency="USD"
        initialMonth="2026-11"
      />,
    );
    await screen.findByText('Maya');
    fireEvent.change(screen.getByLabelText('Statement month'), {
      target: { value: '2026-10' },
    });
    await waitFor(() =>
      expect(load).toHaveBeenLastCalledWith('family-1', 'USD', '2026-10'),
    );
  });
});
