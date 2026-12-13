import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { TutorPricingWithBoundsVM } from '@iconicedu/shared-types';

import { TutorRatesAdminPanel } from './tutor-rates-admin-panel';
import type { TutorRatesAdminApi } from '@iconicedu/web/lib/booking/tutor-booking.api';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const pricing: TutorPricingWithBoundsVM = {
  currency: 'USD',
  asOf: '2026-12-09',
  bounds: {
    effectiveFrom: '2026-01-01',
    minimumMinor: 3000,
    maximumMinor: 6000,
    allowTutorSubmission: false,
    requireStaffApproval: true,
  },
  subjects: [
    {
      subjectId: 'math',
      subject: 'Math',
      defaultRate: { amountMinor: 4000, effectiveFrom: '2026-01-01' },
      currentRate: { amountMinor: 4500, effectiveFrom: '2026-06-01' },
      upcomingRate: null,
      pendingRate: null,
      rateBounds: {
        effectiveFrom: '2026-01-01',
        minimumMinor: 3000,
        maximumMinor: 6000,
        allowTutorSubmission: false,
        requireStaffApproval: true,
      },
      bookingTerms: {
        paymentOption: 'lesson_credit',
        trialEnabled: true,
        trialPriceMinor: 0,
        introductoryOffer: 'none',
        effectiveFrom: '2026-01-01',
        inherited: true,
      },
    },
  ],
  classrooms: [
    {
      classroomId: 'class-a',
      classroom: 'Maya — Algebra',
      learnerDisplayName: 'Maya',
      subjectId: 'math',
      subject: 'Math',
      inBilling: false,
      academyRate: { amountMinor: 5000, effectiveFrom: '2026-09-01' },
      currentRate: { amountMinor: 5200, effectiveFrom: '2026-07-01' },
      upcomingRate: null,
      pendingRate: null,
    },
  ],
};

function fakeApi(): TutorRatesAdminApi & Record<string, ReturnType<typeof vi.fn>> {
  return {
    rates: vi.fn().mockResolvedValue(pricing),
    setSubjectRate: vi.fn().mockResolvedValue({ id: 'r-1' }),
    setBookingTerms: vi.fn().mockResolvedValue({ id: 't-1' }),
    setClassroomRate: vi.fn().mockResolvedValue({ id: 'c-1' }),
  };
}

describe('TutorRatesAdminPanel', () => {
  it("shows the tutor's subject and classroom rates, with the newer classroom rate in effect", async () => {
    const api = fakeApi();
    render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);

    const subjectsSection = (await screen.findByText('Subjects')).closest(
      'div.space-y-3',
    ) as HTMLElement;
    const subject = within(subjectsSection)
      .getByText('Math', { selector: 'p.font-medium' })
      .closest('li') as HTMLElement;
    expect(within(subject).getByText('$45.00')).toBeInTheDocument();
    expect(within(subject).getByText("Tutor's rate")).toBeInTheDocument();
    expect(api.rates).toHaveBeenCalledWith('tutor-a', expect.any(String));
    // The September agreement is newer than the tutor's July classroom rate.
    const classroom = screen.getByText('Maya — Algebra').closest('li') as HTMLElement;
    expect(within(classroom).getByText('$50.00')).toBeInTheDocument();
    expect(within(classroom).getByText('Classroom agreement')).toBeInTheDocument();
    expect(
      within(classroom).getByText('Maya · Math · Not in billing yet'),
    ).toBeInTheDocument();
  });

  it('sets a subject rate within bounds with a reason, even when tutors cannot submit', async () => {
    const api = fakeApi();
    render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
    const subjectsSection = (await screen.findByText('Subjects')).closest(
      'div.space-y-3',
    ) as HTMLElement;
    const subject = within(subjectsSection)
      .getByText('Math', { selector: 'p.font-medium' })
      .closest('li') as HTMLElement;

    await userEvent.click(within(subject).getByRole('button', { name: 'Change rate' }));
    await userEvent.type(within(subject).getByLabelText('New rate (USD)'), '70');
    await userEvent.type(within(subject).getByLabelText('Reason'), 'Annual review');
    await userEvent.click(within(subject).getByRole('button', { name: 'Save rate' }));
    expect(
      await screen.findByText(/Choose a rate from \$30\.00 to \$60\.00/),
    ).toBeVisible();
    expect(api.setSubjectRate).not.toHaveBeenCalled();

    await userEvent.clear(within(subject).getByLabelText('New rate (USD)'));
    await userEvent.type(within(subject).getByLabelText('New rate (USD)'), '55');
    await userEvent.click(within(subject).getByRole('button', { name: 'Save rate' }));
    await waitFor(() =>
      expect(api.setSubjectRate).toHaveBeenCalledWith(
        expect.objectContaining({
          subjectId: 'math',
          tutorProfileId: 'tutor-a',
          amount: 5500,
          reason: 'Annual review',
        }),
      ),
    );
    expect(await screen.findByText(/Saved\. It applies to lessons from/)).toBeVisible();
  });

  it('records a classroom agreement with the tutor', async () => {
    const api = fakeApi();
    render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
    const classroom = (await screen.findByText('Maya — Algebra')).closest(
      'li',
    ) as HTMLElement;

    await userEvent.click(within(classroom).getByRole('button', { name: 'Change rate' }));
    await userEvent.type(within(classroom).getByLabelText('New rate (USD)'), '58');
    await userEvent.type(
      within(classroom).getByLabelText('Agreement with tutor'),
      'Agreed by email on 9 Dec',
    );
    await userEvent.type(within(classroom).getByLabelText('Reason'), 'Advanced work');
    await userEvent.click(within(classroom).getByRole('button', { name: 'Save rate' }));
    await waitFor(() =>
      expect(api.setClassroomRate).toHaveBeenCalledWith(
        'class-a',
        expect.objectContaining({
          amount: 5800,
          tutorAgreement: 'Agreed by email on 9 Dec',
          reason: 'Advanced work',
        }),
      ),
    );
  });

  it('publishes tutor-specific payment, trial, and introductory terms', async () => {
    const api = fakeApi();
    render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
    const bookingSection = (await screen.findByText('Booking terms')).closest(
      'div.space-y-3',
    ) as HTMLElement;
    expect(
      within(bookingSection).getByText(
        'Prepaid credit · Free trial · No introductory offer · effective 2026-01-01',
      ),
    ).toBeVisible();
    expect(
      within(bookingSection).queryByLabelText('Family payment'),
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(bookingSection).getByRole('button', { name: 'Change terms' }),
    );
    const form = within(bookingSection)
      .getByLabelText('Family payment')
      .closest('form') as HTMLElement;
    await userEvent.selectOptions(
      within(form).getByLabelText('Introductory offer'),
      'first_recurring_lesson_free',
    );
    await userEvent.type(within(form).getByLabelText('Reason'), 'Tutor agreement');
    await userEvent.click(within(form).getByRole('button', { name: 'Save terms' }));
    await waitFor(() =>
      expect(api.setBookingTerms).toHaveBeenCalledWith(
        'tutor-a',
        expect.objectContaining({
          subjectId: 'math',
          paymentOption: 'lesson_credit',
          trialEnabled: true,
          introductoryOffer: 'first_recurring_lesson_free',
          reason: 'Tutor agreement',
        }),
      ),
    );
  });

  it('offers no trial once introductory offers replace them (ADR-017)', async () => {
    const api = fakeApi();
    render(
      <TutorRatesAdminPanel
        orgId="org-1"
        tutorProfileId="tutor-a"
        api={api}
        trialsRetired
      />,
    );
    const section = (await screen.findByText('Booking terms')).closest(
      'div.space-y-3',
    ) as HTMLElement;
    await userEvent.click(within(section).getByRole('button', { name: 'Change terms' }));
    expect(within(section).queryByText(/trial/i)).not.toBeInTheDocument();
    await userEvent.type(within(section).getByLabelText('Reason'), 'Agreed');
    await userEvent.click(within(section).getByRole('button', { name: 'Save terms' }));
    await waitFor(() =>
      expect(api.setBookingTerms).toHaveBeenCalledWith(
        'tutor-a',
        expect.objectContaining({ trialEnabled: false }),
      ),
    );
  });

  it('shows rates without change controls when the role can only view them', async () => {
    const api = fakeApi();
    render(
      <TutorRatesAdminPanel
        orgId="org-1"
        tutorProfileId="tutor-a"
        api={api}
        canEdit={false}
      />,
    );
    await screen.findByText('Subjects');
    expect(
      screen.getByText(/Your role can see these rates but not change them\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change rate' })).not.toBeInTheDocument();
    expect(api.setSubjectRate).not.toHaveBeenCalled();
  });
});
