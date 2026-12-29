import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ClassroomBillingVM } from '@iconicedu/shared-types';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { ClassChangesPanel } from './class-changes-panel';

const refresh = vi.fn();
const router = { push: vi.fn(), refresh };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const student = (name: string, status = 'active') => ({
  learnerProfileId: name,
  learnerName: name,
  enrollment: {
    id: `enrollment-${name}`,
    familyId: `family-${name}`,
    status,
    paymentOption: 'pay_after',
    upcomingPaymentOption: null,
    paymentAllowance: { weeks: 1, source: 'academy' },
  },
});

function show(students: unknown[]) {
  const api = {
    classroomBilling: vi
      .fn()
      .mockResolvedValue({ students } as unknown as ClassroomBillingVM),
  };
  const ops = {
    cancelLesson: vi.fn().mockResolvedValue({ cancellation: 'tutor', billable: false }),
    extraLessonOptions: vi
      .fn()
      .mockResolvedValue({ unavailable: 'not_active', options: [] }),
  };
  render(
    <ClassChangesPanel
      orgId="org-1"
      classroomId="room-a"
      api={api}
      ops={ops as unknown as BillingOperationsApi}
    />,
  );
  return { api, ops };
}

beforeEach(() => vi.clearAllMocks());

it("cancels a lesson of the class's only student without looking them up", async () => {
  const { api, ops } = show([student('Mia')]);
  const form = await screen.findByRole('form', { name: 'Change one lesson' });
  expect(within(form).queryByLabelText(/Enrollment|Student/)).toBeNull();
  await userEvent.type(within(form).getByLabelText(/Lesson start/), '2027-01-05T17:00');
  await userEvent.selectOptions(
    within(form).getByLabelText('What happened'),
    'cancel_tutor',
  );
  await userEvent.type(within(form).getByLabelText(/Reason/), 'Tutor is ill');
  await userEvent.click(
    within(form).getByRole('button', { name: 'Record lesson change' }),
  );
  expect(ops.cancelLesson).toHaveBeenCalledWith(
    'enrollment-Mia',
    expect.objectContaining({ cancelledBy: 'tutor' }),
  );
  // The result stays on screen while the class is read again.
  await waitFor(() => expect(api.classroomBilling).toHaveBeenCalledTimes(2));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Lesson cancelled by the tutor/)).toBeInTheDocument();
  // The academy's own adjustments stay on the Billing page.
  expect(screen.queryByText('Billing adjustments')).toBeNull();

  const extra = screen.getByRole('form', { name: 'Book an extra lesson' });
  await userEvent.click(within(extra).getByRole('button', { name: 'Find times' }));
  expect(ops.extraLessonOptions).toHaveBeenCalledWith('enrollment-Mia');
});

it('asks which student in a group class', async () => {
  show([student('Mia'), student('Theo', 'withdrawn')]);
  const form = await screen.findByRole('form', { name: 'Change one lesson' });
  expect(
    within(within(form).getByLabelText(/Student/))
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['Choose…', 'Mia', 'Theo (withdrawn)']);
});

it('says so when the class is not in billing', async () => {
  show([{ learnerProfileId: 'a', learnerName: 'Mia', enrollment: null }]);
  expect(await screen.findByText(/isn’t in billing yet/)).toBeInTheDocument();
  expect(screen.queryByRole('form')).toBeNull();
});
