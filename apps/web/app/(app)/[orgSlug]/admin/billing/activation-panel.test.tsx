import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { ActivationPanel } from './activation-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

function fakeOps(overrides: Partial<Record<keyof BillingOperationsApi, unknown>> = {}) {
  return new Proxy(overrides, {
    get: (target, key: string) => {
      if (!(key in target)) target[key as keyof BillingOperationsApi] = vi.fn();
      return target[key as keyof BillingOperationsApi];
    },
  }) as unknown as BillingOperationsApi & Record<string, ReturnType<typeof vi.fn>>;
}

const classroom = {
  learningSpaceId: 'space-a',
  title: 'Maths with Sam',
  learnerProfileId: 'learner-a',
  tutorProfileId: 'tutor-a',
  subjectId: 'subject-a',
  billingFamilyIds: ['family-a'],
  currency: 'USD',
  paymentOption: 'lesson_credit' as const,
  proposedBillingStartDate: '2027-01-01',
  lessonMinutes: 60,
  lessonPrice: { familyPriceMinor: 4500, tutorPayMinor: 3000 },
  issues: [],
  ready: true,
};

const dryRun = (classrooms: unknown[]) => ({
  generatedAt: '2026-12-06T00:00:00Z',
  truncated: false,
  summary: { classrooms: classrooms.length, ready: classrooms.length },
  manualChecks: ['Confirm each family has no open legacy payment link.'],
  classrooms,
});

beforeEach(() => vi.clearAllMocks());

it('lists classrooms awaiting activation in a table', async () => {
  const ops = fakeOps({
    activationDryRun: vi.fn().mockResolvedValue(dryRun([classroom])),
  });
  render(<ActivationPanel ops={ops} />);
  const table = await screen.findByRole('table', {
    name: 'Classrooms awaiting activation',
  });
  const row = within(table).getByText('Maths with Sam').closest('tr')!;
  expect(within(row).getByText('$45.00')).toBeTruthy();
  expect(within(row).getByText('$30.00')).toBeTruthy();
  expect(within(row).getByText('Ready')).toBeTruthy();
  expect(screen.getByText('1 of 1 classrooms are ready.')).toBeTruthy();
  expect(screen.getByText(/no open legacy payment link/)).toBeTruthy();
});

it('shows an empty state once every classroom is on monthly billing', async () => {
  const ops = fakeOps({ activationDryRun: vi.fn().mockResolvedValue(dryRun([])) });
  render(<ActivationPanel ops={ops} />);
  expect(
    await screen.findByText('Every classroom is already on monthly billing'),
  ).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});

it('blocks activation until staff confirm the legacy collection is closed', async () => {
  const ops = fakeOps({
    activationDryRun: vi
      .fn()
      .mockResolvedValueOnce(dryRun([classroom]))
      .mockResolvedValue(dryRun([])),
    activateClassroom: vi.fn().mockResolvedValue({
      enrollmentId: 'enrollment-a',
      learningSpaceId: 'space-a',
      paymentOption: 'lesson_credit',
      billingStartDate: '2027-01-01',
      openingCreditMinor: 2500,
    }),
  });
  const user = userEvent.setup();
  render(<ActivationPanel ops={ops} />);
  await user.click(
    await screen.findByRole('button', { name: 'Activate Maths with Sam' }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  await user.type(dialog.getByLabelText(/Unused legacy credit/), '25');
  await user.type(dialog.getByLabelText('Legacy reference'), 'OLD-9');
  await user.type(dialog.getByLabelText('Reason'), 'Moving to monthly billing');
  await user.click(dialog.getByRole('button', { name: 'Start monthly billing' }));
  // The browser refuses the form until the box is ticked.
  expect(ops.activateClassroom).not.toHaveBeenCalled();
  await user.click(dialog.getByLabelText(/legacy payment link and balance are closed/));
  await user.click(dialog.getByRole('button', { name: 'Start monthly billing' }));
  expect(ops.activateClassroom).toHaveBeenCalledWith(
    'space-a',
    expect.objectContaining({
      billingFamilyId: 'family-a',
      paymentOption: 'lesson_credit',
      billingStartDate: '2027-01-01',
      openingCreditMinor: 2500,
      openingCreditReference: 'OLD-9',
      legacyCollectionClosed: true,
    }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Monthly billing starts 2027-01-01',
  );
  expect(
    await screen.findByText('Every classroom is already on monthly billing'),
  ).toBeTruthy();
});

it('only offers activation when no issue has to be fixed first', async () => {
  const ops = fakeOps({
    activationDryRun: vi.fn().mockResolvedValue(
      dryRun([
        { ...classroom, issues: ['no_rate'], ready: false },
        {
          ...classroom,
          learningSpaceId: 'space-b',
          title: 'ELA with Sam',
          billingFamilyIds: ['family-a', 'family-b'],
          issues: ['multiple_billing_families'],
          ready: false,
        },
      ]),
    ),
  });
  render(<ActivationPanel ops={ops} />);
  expect(
    await screen.findByRole('button', { name: 'Activate Maths with Sam' }),
  ).toBeDisabled();
  expect(screen.getByText('No rate in effect')).toBeTruthy();
  // Staff choose the payer in the dialog.
  expect(screen.getByRole('button', { name: 'Activate ELA with Sam' })).toBeEnabled();
});

it('names the issue when the API blocks activation', async () => {
  const ops = fakeOps({
    activationDryRun: vi.fn().mockResolvedValue(dryRun([classroom])),
    activateClassroom: vi
      .fn()
      .mockRejectedValue(
        new ApiHttpError(
          409,
          'This classroom can’t be activated yet: No rate in effect.',
        ),
      ),
  });
  const user = userEvent.setup();
  render(<ActivationPanel ops={ops} />);
  await user.click(
    await screen.findByRole('button', { name: 'Activate Maths with Sam' }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  await user.type(dialog.getByLabelText('Reason'), 'Moving to monthly billing');
  await user.click(dialog.getByLabelText(/legacy payment link and balance are closed/));
  await user.click(dialog.getByRole('button', { name: 'Start monthly billing' }));
  expect(
    await dialog.findByText('This classroom can’t be activated yet: No rate in effect.'),
  ).toBeTruthy();
});
