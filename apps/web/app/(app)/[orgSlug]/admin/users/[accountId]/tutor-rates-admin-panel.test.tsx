import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { TutorPricingWithBoundsVM } from '@iconicedu/shared-types';

import { TutorRatesAdminPanel, payRequestLine } from './tutor-rates-admin-panel';
import type { TutorRatesAdminApi } from '@iconicedu/web/lib/booking/tutor-booking.api';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

// As staff who set prices get it: with the family pricing (ADR-040 §3).
const pricing: TutorPricingWithBoundsVM = {
  currency: 'USD',
  asOf: '2026-12-09',
  familyPricing: { current: null, upcoming: null },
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

function fakeApi(): TutorRatesAdminApi & Record<string, ReturnType<typeof vi.fn>> {
  return {
    rates: vi.fn().mockResolvedValue(pricing),
    setSubjectRate: vi.fn().mockResolvedValue({ id: 'r-1' }),
    setBookingTerms: vi.fn().mockResolvedValue({ id: 't-1' }),
    setClassroomPrices: vi.fn().mockResolvedValue({ ids: ['c-1'] }),
    setFamilyPricing: vi.fn().mockResolvedValue({ id: 'f-1' }),
    setPayCurrency: vi.fn().mockResolvedValue({ id: 'p-1' }),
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
    expect(within(classroom).getByText('Set for this class')).toBeInTheDocument();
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

  it('changes a class price from today, with one reason (ADR-042)', async () => {
    const api = fakeApi();
    render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
    const classroom = (await screen.findByText('Maya — Algebra')).closest(
      'li',
    ) as HTMLElement;

    await userEvent.click(
      within(classroom).getByRole('button', { name: 'Change prices' }),
    );
    const pay = within(classroom).getByLabelText(/^Tutor is paid \(USD/);
    await userEvent.clear(pay);
    await userEvent.type(pay, '58');
    await userEvent.type(within(classroom).getByLabelText(/^Reason/), 'Agreed by email');
    await userEvent.click(within(classroom).getByRole('button', { name: 'Save prices' }));
    await waitFor(() =>
      expect(api.setClassroomPrices).toHaveBeenCalledWith('class-a', {
        tutorPay: { currency: 'USD', amountMinor: 5800 },
        effectiveFrom: new Date().toISOString().slice(0, 10),
        reason: 'Agreed by email',
      }),
    );
  });

  it('shows a class rate saved for later, so a save never looks lost (ADR-042)', async () => {
    const api = fakeApi();
    api.rates.mockResolvedValue({
      ...pricing,
      classrooms: [
        {
          ...pricing.classrooms[0]!,
          academyRate: null,
          currentRate: null,
          academyUpcomingRate: { amountMinor: 6100, effectiveFrom: '2027-01-04' },
        },
      ],
    });
    render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
    const classroom = (await screen.findByText('Maya — Algebra')).closest(
      'li',
    ) as HTMLElement;
    expect(
      within(classroom).getByText('Changes to $61.00 from 2027-01-04'),
    ).toBeInTheDocument();
  });

  it('publishes tutor-specific payment and introductory terms', async () => {
    const api = fakeApi();
    render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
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

  it('leaves family pricing out when the API sends none (ADR-040 §3)', async () => {
    const api = fakeApi();
    api.rates.mockResolvedValue({ ...pricing, familyPricing: undefined });
    render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
    expect(await screen.findByText('Booking terms')).toBeInTheDocument();
    expect(screen.queryByText('Family pricing for this tutor')).toBeNull();
  });

  describe('family pricing for this tutor (ADR-035)', () => {
    const priced = (marginMinor: number): TutorPricingWithBoundsVM => ({
      ...pricing,
      familyPricing: { current: null, upcoming: null },
      subjects: [
        {
          ...pricing.subjects[0]!,
          familyPricing: {
            current: {
              method: 'fixed_rate',
              amount: 4500 + marginMinor,
              effectiveFrom: '2026-11-01',
            },
            upcoming: null,
          },
          hourlyPrice: {
            familyMinor: 4500 + marginMinor,
            tutorPayMinor: 4500,
            marginMinor,
            source: 'tutor_subject_family_price',
          },
        },
      ],
    });
    const familySection = async () =>
      (await screen.findByText('Family pricing for this tutor')).closest(
        'div.space-y-3',
      ) as HTMLElement;
    const row = (section: HTMLElement, name: string) =>
      within(section)
        .getByText(name, { selector: 'p.font-medium' })
        .closest('li') as HTMLElement;

    it('shows one rule per level, and what an hour costs families now', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue(priced(1500));
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const section = await familySection();
      expect(screen.queryByText('Academy margin for this tutor')).not.toBeInTheDocument();
      expect(screen.queryByText('Family prices')).not.toBeInTheDocument();
      const math = row(section, 'Math');
      expect(within(math).getByText('$60.00 an hour')).toBeInTheDocument();
      expect(within(math).getByText('Tutor override')).toBeInTheDocument();
      expect(
        within(math).getByText(
          "Families pay $60.00 an hour · tutor $45.00 · academy $15.00, from this tutor's override for the subject.",
        ),
      ).toBeInTheDocument();
      const all = row(section, 'All subjects');
      expect(within(all).getByText('No override')).toBeInTheDocument();
      expect(within(all).getByText('Subject or academy rule')).toBeInTheDocument();
    });

    it('shows a rule built on the tutor’s rate, and its next change', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue({
        ...pricing,
        familyPricing: {
          current: { method: 'plus_amount', amount: 500, effectiveFrom: '2026-12-01' },
          upcoming: { method: 'plus_percent', amount: 2000, effectiveFrom: '2027-02-01' },
        },
        subjects: [
          {
            ...pricing.subjects[0]!,
            hourlyPrice: {
              familyMinor: 5000,
              tutorPayMinor: 4500,
              marginMinor: 500,
              source: 'tutor_margin',
            },
          },
        ],
      });
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const all = row(await familySection(), 'All subjects');
      expect(within(all).getByText('Tutor rate + $5.00 a lesson')).toBeInTheDocument();
      expect(within(all).getByText('Prices 1 of 1 subjects now.')).toBeInTheDocument();
      expect(
        within(all).getByText(/Changes to Tutor rate \+ 20% from 2027-02-01/),
      ).toBeInTheDocument();
    });

    it('says when an hour loses money', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue(priced(-500));
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const math = row(await familySection(), 'Math');
      expect(
        within(math).getByText(
          /The tutor costs more than the price, so each hour loses \$5\.00\./,
        ),
      ).toBeInTheDocument();
    });

    it('saves a fixed rate below the tutor’s pay and warns, without blocking', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue(priced(1500));
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const math = row(await familySection(), 'Math');
      await userEvent.click(within(math).getByRole('button', { name: 'Change' }));
      await userEvent.selectOptions(
        within(math).getByLabelText('Families pay'),
        'fixed_rate',
      );
      await userEvent.type(within(math).getByLabelText('Per hour (USD)'), '40');
      expect(
        within(math).getByText(/families pay \$40\.00 for a one-hour lesson/),
      ).toBeInTheDocument();
      await userEvent.type(within(math).getByLabelText('Reason'), 'Sibling class');
      await userEvent.click(
        within(math).getByRole('button', { name: 'Save family pricing' }),
      );
      await waitFor(() =>
        expect(api.setFamilyPricing).toHaveBeenCalledWith(
          'tutor-a',
          expect.objectContaining({
            subjectId: 'math',
            currency: 'USD',
            method: 'fixed_rate',
            amount: 4000,
            reason: 'Sibling class',
          }),
        ),
      );
      expect(
        await screen.findByText(
          /below the tutor's pay of \$45\.00 an hour, so the academy loses \$5\.00 on each hour/,
        ),
      ).toBeVisible();
    });

    it('switches one subject to the tutor’s rate plus a percentage, with a worked example', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue(priced(1500));
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const math = row(await familySection(), 'Math');
      await userEvent.click(within(math).getByRole('button', { name: 'Change' }));
      await userEvent.selectOptions(
        within(math).getByLabelText('Families pay'),
        'plus_percent',
      );
      await userEvent.type(within(math).getByLabelText('Percentage'), '12.5');
      expect(
        within(math).getByText(
          'Tutor $45.00 an hour → families pay $50.63 for a one-hour lesson; the academy keeps $5.63.',
        ),
      ).toBeInTheDocument();
      await userEvent.type(within(math).getByLabelText('Reason'), 'Agreed split');
      await userEvent.click(
        within(math).getByRole('button', { name: 'Save family pricing' }),
      );
      await waitFor(() =>
        expect(api.setFamilyPricing).toHaveBeenCalledWith(
          'tutor-a',
          expect.objectContaining({
            subjectId: 'math',
            method: 'plus_percent',
            amount: 1250,
            reason: 'Agreed split',
          }),
        ),
      );
    });

    it('sets a fixed amount a lesson for all of the tutor’s subjects', async () => {
      const api = fakeApi();
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const all = row(await familySection(), 'All subjects');
      await userEvent.click(within(all).getByRole('button', { name: 'Override' }));
      expect(within(all).queryByRole('option', { name: /Remove override/ })).toBeNull();
      await userEvent.selectOptions(
        within(all).getByLabelText('Families pay'),
        'plus_amount',
      );
      await userEvent.type(within(all).getByLabelText('Per lesson (USD)'), '5');
      await userEvent.type(within(all).getByLabelText('Reason'), 'Sri Lanka pricing');
      await userEvent.click(
        within(all).getByRole('button', { name: 'Save family pricing' }),
      );
      await waitFor(() =>
        expect(api.setFamilyPricing).toHaveBeenCalledWith(
          'tutor-a',
          expect.objectContaining({ method: 'plus_amount', amount: 500 }),
        ),
      );
      expect(api.setFamilyPricing.mock.calls[0]![1]).not.toHaveProperty('subjectId');
    });

    it('sets an override in an enabled family currency (ADR-035 phase 3b)', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue({
        ...pricing,
        familyPricingInCurrencies: [
          {
            currency: 'LKR',
            familyPricing: {
              current: {
                method: 'fixed_rate',
                amount: 600000,
                effectiveFrom: '2026-11-01',
              },
              upcoming: null,
            },
            subjects: [
              { subjectId: 'math', familyPricing: { current: null, upcoming: null } },
            ],
          },
        ],
      });
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const section = await familySection();
      await userEvent.selectOptions(
        within(section).getByLabelText('Pricing currency'),
        'LKR',
      );
      expect(
        within(section).getByText(/An override in LKR prices this tutor/),
      ).toBeVisible();
      const math = row(section, 'Math');
      await userEvent.click(within(math).getByRole('button', { name: 'Override' }));
      await userEvent.selectOptions(
        within(math).getByLabelText('Families pay'),
        'fixed_rate',
      );
      await userEvent.type(within(math).getByLabelText('Per hour (LKR)'), '5500');
      await userEvent.type(within(math).getByLabelText('Reason'), 'Sri Lanka families');
      await userEvent.click(
        within(math).getByRole('button', { name: 'Save family pricing' }),
      );
      await waitFor(() =>
        expect(api.setFamilyPricing).toHaveBeenCalledWith(
          'tutor-a',
          expect.objectContaining({
            subjectId: 'math',
            currency: 'LKR',
            method: 'fixed_rate',
            amount: 550000,
          }),
        ),
      );
    });

    it('removes an override, so the subject or academy rule applies', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue(priced(1500));
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const math = row(await familySection(), 'Math');
      await userEvent.click(within(math).getByRole('button', { name: 'Change' }));
      await userEvent.selectOptions(within(math).getByLabelText('Families pay'), 'none');
      expect(within(math).queryByLabelText(/Per hour|Per lesson|Percentage/)).toBeNull();
      await userEvent.type(within(math).getByLabelText('Reason'), 'Use the subject rule');
      await userEvent.click(
        within(math).getByRole('button', { name: 'Save family pricing' }),
      );
      await waitFor(() =>
        expect(api.setFamilyPricing).toHaveBeenCalledWith(
          'tutor-a',
          expect.objectContaining({ subjectId: 'math', method: 'none', amount: 0 }),
        ),
      );
    });

    it('asks for an amount it can read', async () => {
      const api = fakeApi();
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const all = row(await familySection(), 'All subjects');
      await userEvent.click(within(all).getByRole('button', { name: 'Override' }));
      await userEvent.selectOptions(
        within(all).getByLabelText('Families pay'),
        'plus_amount',
      );
      await userEvent.type(within(all).getByLabelText('Per lesson (USD)'), 'five');
      await userEvent.type(within(all).getByLabelText('Reason'), 'Typo');
      await userEvent.click(
        within(all).getByRole('button', { name: 'Save family pricing' }),
      );
      expect(await screen.findByText('Enter the amount, like 5.00.')).toBeVisible();
      expect(api.setFamilyPricing).not.toHaveBeenCalled();
    });

    it('ends a class’s family price by leaving it empty', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue({
        ...pricing,
        classrooms: [
          {
            ...pricing.classrooms[0]!,
            familyPrice: {
              current: { amountMinor: 1250, effectiveFrom: '2026-11-01' },
              upcoming: null,
            },
          },
        ],
      });
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const classroom = (await screen.findByText('Maya — Algebra')).closest(
        'li',
      ) as HTMLElement;
      const family = within(classroom).getByRole('group', { name: 'Family pays' });
      expect(within(family).getByText('$12.50')).toBeInTheDocument();
      await userEvent.click(
        within(classroom).getByRole('button', { name: 'Change prices' }),
      );
      await userEvent.clear(within(classroom).getByLabelText(/^Family pays \(USD/));
      await userEvent.type(within(classroom).getByLabelText(/^Reason/), 'Usual price');
      await userEvent.click(
        within(classroom).getByRole('button', { name: 'Save prices' }),
      );
      await waitFor(() =>
        expect(api.setClassroomPrices).toHaveBeenCalledWith(
          'class-a',
          expect.objectContaining({ familyPrice: { currency: 'USD', amountMinor: 0 } }),
        ),
      );
      expect(api.setClassroomPrices.mock.calls[0]![1]).not.toHaveProperty('tutorPay');
    });
  });

  describe('a tutor paid in another currency (ADR-026 step 2)', () => {
    const inLkr: TutorPricingWithBoundsVM = {
      ...pricing,
      currency: 'LKR',
      billingCurrency: 'USD',
      familyPricing: {
        current: { method: 'fixed_rate', amount: 1500, effectiveFrom: '2026-12-01' },
        upcoming: null,
      },
      subjects: [
        {
          ...pricing.subjects[0]!,
          currentRate: { amountMinor: 200_000, effectiveFrom: '2026-12-01' },
          hourlyPrice: {
            familyMinor: 1500,
            tutorPayMinor: 625,
            marginMinor: 875,
            source: 'tutor_family_price',
            payCurrency: 'LKR',
            tutorPayLocalMinor: 200_000,
            rate: '320',
            rateEstimated: true,
          },
        },
      ],
    };
    const section = async (title: string) =>
      (await screen.findByText(title)).closest('div.space-y-3') as HTMLElement;

    it('shows LKR pay with its USD value, and family pricing in USD', async () => {
      const api = fakeApi();
      api.rates.mockResolvedValue(inLkr);
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
      const pay = await section('Pay currency');
      expect(within(pay).getByText('Paid in LKR')).toBeInTheDocument();
      expect(within(pay).getByText('Not USD')).toBeInTheDocument();
      const family = await section('Family pricing for this tutor');
      expect(
        within(family).getByText(
          /Families pay \$15\.00 an hour · tutor LKR\s?2,000\.00 \(\$6\.25 at 320 LKR per USD, estimated\) · academy \$8\.75/,
        ),
      ).toBeInTheDocument();
      await userEvent.click(
        within(family)
          .getByText('All subjects', { selector: 'p.font-medium' })
          .closest('li')!
          .querySelector('button')!,
      );
      expect(within(family).getByText('$15.00 an hour')).toBeInTheDocument();
      expect(within(family).getByLabelText('Per hour (USD)')).toBeVisible();
    });

    it('pays the tutor in another currency from a month', async () => {
      const api = fakeApi();
      render(<TutorRatesAdminPanel orgId="org-1" tutorProfileId="tutor-a" api={api} />);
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
      /^Asked for LKR\s?2,000\.00 an hour at sign-up\. Review it under Billing → Tutor rates\.$/,
    );
    expect(
      payRequestLine({
        ...request,
        status: 'approved',
        approvedCurrency: 'LKR',
        approvedHourlyRateMinor: 180_000,
        approvedEffectiveMonth: '2027-01',
      }),
    ).toMatch(/approved LKR\s?1,800\.00 an hour from 2027-01\.$/);
    expect(
      payRequestLine({ ...request, status: 'declined', decisionReason: 'Too high' }),
    ).toMatch(/declined: Too high\.$/);
  });
});
