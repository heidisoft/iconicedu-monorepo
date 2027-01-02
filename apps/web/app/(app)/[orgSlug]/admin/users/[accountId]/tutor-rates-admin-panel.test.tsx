import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  PriceTableClassVM,
  PriceTableVM,
  TutorPricingWithBoundsVM,
} from '@iconicedu/shared-types';

import { TutorRatesAdminPanel, payRequestLine } from './tutor-rates-admin-panel';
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

const priceTable: PriceTableVM = {
  asOf: '2026-12-09',
  payCurrency: 'USD',
  academyCurrency: 'USD',
  familyCurrency: 'USD',
  familyCurrencies: ['USD'],
  showsFamilyPrices: true,
  gradeIds: [],
  subjects: [
    {
      subjectId: 'math',
      subject: 'Math',
      range: null,
      rows: [
        {
          gradeId: null,
          tutorPay: {
            current: { amountMinor: 4500, effectiveFrom: '2026-06-01' },
            upcoming: null,
          },
          tutorHourly: { amountMinor: 4500, source: 'tutor' },
          familyPricing: { current: null, upcoming: null },
          hourlyPrice: null,
        },
      ],
    },
  ],
};
const classMoney: PriceTableClassVM = {
  classroomId: 'class-a',
  classroom: 'Maya — Algebra',
  subjectId: 'math',
  gradeIds: ['grade_7'],
  tutorHourlyMinor: 5000,
  families: [{ currency: 'AUD', hourlyMinor: 4000, count: 1 }],
  margin: { currency: 'AUD', amountMinor: -1000, exchangeRate: null },
};

function fakeApi(): TutorRatesAdminApi & Record<string, ReturnType<typeof vi.fn>> {
  return {
    rates: vi.fn().mockResolvedValue(pricing),
    priceTable: vi.fn().mockResolvedValue(priceTable),
    savePriceTable: vi.fn().mockResolvedValue({ saved: 1, classes: [] }),
    priceTableClasses: vi.fn().mockResolvedValue([classMoney]),
    classroomBilling: vi.fn(),
    setBookingTerms: vi.fn().mockResolvedValue({ id: 't-1' }),
    setClassroomPrices: vi.fn().mockResolvedValue({ ids: ['c-1'] }),
    setPayCurrency: vi.fn().mockResolvedValue({ id: 'p-1' }),
  };
}

describe('TutorRatesAdminPanel', () => {
  it('shows the price table and each class’s money, linking to the class (ADR-043)', async () => {
    const api = fakeApi();
    render(
      <TutorRatesAdminPanel
        orgId="org-1"
        orgSlug="acme"
        tutorProfileId="tutor-a"
        api={api}
      />,
    );
    expect(await screen.findByRole('region', { name: 'Math' })).toBeInTheDocument();
    expect(api.priceTable).toHaveBeenCalledWith(
      { tutorProfileId: 'tutor-a' },
      { asOf: expect.any(String) },
    );
    const link = screen.getByRole('link', { name: 'Maya — Algebra' });
    expect(link).toHaveAttribute('href', '/acme/admin/classrooms/class-a');
    const row = within(link.closest('li') as HTMLElement);
    expect(await row.findByText('Tutor gets $50.00 an hour')).toBeInTheDocument();
    expect(
      row.getByText(/Maya · Math · Not in billing yet · Family pays A\$40\.00/),
    ).toBeInTheDocument();
    expect(row.getByText(/Academy loses A\$10\.00/)).toBeInTheDocument();
    expect(row.queryByRole('button')).toBeNull();
  });

  it('saves the table, then reads the prices again', async () => {
    const api = fakeApi();
    render(
      <TutorRatesAdminPanel
        orgId="org-1"
        orgSlug="acme"
        tutorProfileId="tutor-a"
        api={api}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Edit prices' }));
    const form = within(await screen.findByRole('form', { name: 'Edit prices' }));
    const pay = form.getByLabelText('Tutor is paid (USD)');
    await userEvent.clear(pay);
    await userEvent.type(pay, '55');
    await userEvent.type(form.getByLabelText(/^Reason/), 'Annual review');
    await userEvent.click(form.getByRole('button', { name: 'Save prices' }));
    await waitFor(() =>
      expect(api.savePriceTable).toHaveBeenCalledWith(
        { tutorProfileId: 'tutor-a' },
        expect.objectContaining({
          rows: [{ subjectId: 'math', gradeIds: null, tutorPayMinor: 5500 }],
          reason: 'Annual review',
        }),
      ),
    );
    expect(
      await screen.findByText(/Saved\. New bookings use these prices/),
    ).toBeVisible();
    await waitFor(() => expect(api.priceTable).toHaveBeenCalledTimes(2));
  });

  it('publishes tutor-specific payment and introductory terms', async () => {
    const api = fakeApi();
    render(
      <TutorRatesAdminPanel
        orgId="org-1"
        orgSlug="acme"
        tutorProfileId="tutor-a"
        api={api}
      />,
    );
    const bookingSection = (await screen.findByText('Booking terms')).closest(
      'div.space-y-3',
    ) as HTMLElement;
    expect(
      within(bookingSection).getByText(
        'Prepaid credit · No introductory offer · effective 2026-01-01',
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
          introductoryOffer: 'first_recurring_lesson_free',
          reason: 'Tutor agreement',
        }),
      ),
    );
  });

  it('shows rates without change controls when the role can only view them', async () => {
    const api = fakeApi();
    render(
      <TutorRatesAdminPanel
        orgId="org-1"
        orgSlug="acme"
        tutorProfileId="tutor-a"
        api={api}
        canEdit={false}
      />,
    );
    await screen.findByRole('region', { name: 'Math' });
    expect(
      screen.getByText(/Your role can see these rates but not change them\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit prices' })).not.toBeInTheDocument();
  });

  describe('a tutor paid in another currency (ADR-026 step 2)', () => {
    const section = async (title: string) =>
      (await screen.findByText(title)).closest('div.space-y-3') as HTMLElement;

    it('says what the tutor is paid in', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue({
        ...pricing,
        currency: 'LKR',
        billingCurrency: 'USD',
      });
      render(
        <TutorRatesAdminPanel
          orgId="org-1"
          orgSlug="acme"
          tutorProfileId="tutor-a"
          api={api}
        />,
      );
      const pay = await section('Pay currency');
      expect(within(pay).getByText('Paid in LKR')).toBeInTheDocument();
      expect(within(pay).getByText('Not USD')).toBeInTheDocument();
    });

    it('pays the tutor in another currency from a month', async () => {
      const api = fakeApi();
      render(
        <TutorRatesAdminPanel
          orgId="org-1"
          orgSlug="acme"
          tutorProfileId="tutor-a"
          api={api}
        />,
      );
      const pay = await section('Pay currency');
      expect(within(pay).getByText('Paid in USD')).toBeInTheDocument();
      await userEvent.click(within(pay).getByRole('button', { name: 'Change' }));
      const form = within(screen.getByRole('form', { name: 'Change pay currency' }));
      await userEvent.selectOptions(form.getByLabelText(/Currency/), 'LKR');
      await userEvent.type(form.getByLabelText('Reason'), 'Paid in Sri Lanka');
      await userEvent.click(form.getByRole('button', { name: 'Save pay currency' }));
      await waitFor(() =>
        expect(api.setPayCurrency).toHaveBeenCalledWith('tutor-a', {
          currency: 'LKR',
          effectiveMonth: expect.stringMatching(/^\d{4}-\d{2}$/),
          reason: 'Paid in Sri Lanka',
        }),
      );
    });
  });
});

describe('pay asked for at sign-up (ADR-026 step 2c)', () => {
  const request = {
    id: 'r1',
    tutorProfileId: 't1',
    tutorDisplayName: null,
    currency: 'LKR',
    hourlyRateMinor: 200_000,
    lines: [],
    needsReview: false,
    note: null,
    status: 'pending' as const,
    createdAt: '2026-12-18T10:00:00.000Z',
    decidedAt: null,
    decisionReason: null,
    approvedCurrency: null,
    approvedHourlyRateMinor: null,
    approvedEffectiveMonth: null,
    billingCurrency: 'USD',
  };
  it('says where to review a waiting request, and what was decided', () => {
    expect(payRequestLine(request)).toMatch(
      /^Asked for LKR\s?2,000\.00 an hour\. Review it under Billing → Tutor rates\.$/,
    );
    expect(
      payRequestLine({
        ...request,
        status: 'approved',
        approvedCurrency: 'LKR',
        approvedHourlyRateMinor: 180_000,
        approvedEffectiveMonth: '2027-01',
      }),
    ).toMatch(/^Pay approved from 2027-01: LKR\s?1,800\.00 an hour\.$/);
    expect(
      payRequestLine({ ...request, status: 'declined', decisionReason: 'Too high' }),
    ).toMatch(/declined: Too high\.$/);
    expect(
      payRequestLine({
        ...request,
        needsReview: true,
        lines: [
          {
            subjectId: 'math',
            subject: 'Math',
            gradeIds: ['grade_6'],
            hourlyRateMinor: 250_000,
          },
        ],
      }),
    ).toMatch(/Math, Grade 6: LKR\s?2,500\.00 an hour, with no range in LKR to check/);
  });
});
