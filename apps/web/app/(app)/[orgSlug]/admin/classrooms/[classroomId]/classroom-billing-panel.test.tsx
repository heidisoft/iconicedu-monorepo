import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ClassroomBillingVM } from '@iconicedu/shared-types';

import { ClassroomBillingPanel } from './classroom-billing-panel';
import type { TutorRatesAdminApi } from '@iconicedu/web/lib/booking/tutor-booking.api';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const billing: ClassroomBillingVM = {
  classroomId: 'room-a',
  asOf: '2026-12-20',
  priceable: true,
  enrollment: {
    id: 'enrollment-a',
    status: 'active',
    familyId: 'family-a',
    familyName: 'Rivera family',
    learnerName: 'Mia',
    subject: 'Maths',
    paymentOption: 'pay_after',
    billingStartDate: '2026-12-01',
  },
  tutor: { profileId: 'tutor-a', name: 'Ana' },
  rateCurrency: 'USD',
  billingCurrency: 'USD',
  rates: {
    classroomId: 'room-a',
    classroom: 'Mia · Maths',
    learnerDisplayName: 'Mia',
    subjectId: 'maths',
    subject: 'Maths',
    inBilling: true,
    academyRate: { amountMinor: 4000, effectiveFrom: '2026-12-01' },
    currentRate: null,
    upcomingRate: null,
    pendingRate: null,
    familyPrice: {
      current: { amountMinor: 5500, effectiveFrom: '2026-12-01' },
      upcoming: null,
    },
  },
  subjectRate: { amountMinor: 3500, effectiveFrom: '2026-06-01' },
  hourlyPrice: {
    familyMinor: 5000,
    tutorPayMinor: 3500,
    marginMinor: 1500,
    source: 'organization',
  },
  history: [
    {
      id: 'event-a',
      action: 'classroom_pricing_override_published',
      createdAt: '2026-12-01T10:00:00.000Z',
      actorKind: 'staff',
      actorName: 'Sam',
      reason: 'Agreed at enrollment',
      kind: 'classroom_family_price',
      currency: 'USD',
      amountMinor: 5500,
      marginUnit: null,
      effectiveFrom: '2026-12-01',
      requestedFrom: null,
      tutorAgreement: null,
    },
  ],
};

function fakeApi(result: ClassroomBillingVM = billing) {
  return {
    classroomBilling: vi.fn().mockResolvedValue(result),
    setClassroomRate: vi.fn().mockResolvedValue({ id: 'c-1' }),
    endClassroomFamilyPrice: vi.fn().mockResolvedValue({ id: 'cf-1' }),
  } as unknown as TutorRatesAdminApi & Record<string, ReturnType<typeof vi.fn>>;
}

const section = async (title: string) =>
  (await screen.findByText(title, { selector: 'h3' })).closest(
    'div.space-y-3',
  ) as HTMLElement;

describe('ClassroomBillingPanel', () => {
  it('shows who pays, the prices in effect and the change history', async () => {
    const api = fakeApi();
    render(
      <ClassroomBillingPanel orgId="org-1" classroomId="room-a" canEdit api={api} />,
    );

    const enrollment = await section('Enrollment');
    expect(within(enrollment).getByText('Rivera family')).toBeInTheDocument();
    expect(within(enrollment).getByText('Mia · Maths · with Ana')).toBeInTheDocument();
    expect(within(enrollment).getByText('Postpaid monthly')).toBeInTheDocument();
    expect(api.classroomBilling).toHaveBeenCalledWith('room-a', expect.any(String));

    const family = await section('Family price');
    expect(within(family).getByText('$55.00 an hour')).toBeInTheDocument();
    expect(within(family).getByText(/families pay \$50\.00 an hour/)).toBeInTheDocument();

    const pay = await section('Tutor pay');
    expect(within(pay).getByText('$40.00')).toBeInTheDocument();
    expect(within(pay).getByText('Classroom agreement')).toBeInTheDocument();

    const history = await section('History');
    expect(within(history).getByText('Family price')).toBeInTheDocument();
    expect(within(history).getByText('Agreed at enrollment')).toBeInTheDocument();
    expect(within(history).getByText(/^Sam · /)).toBeInTheDocument();
  });

  it("can only end the family's existing price (ADR-035)", async () => {
    const api = fakeApi();
    render(
      <ClassroomBillingPanel orgId="org-1" classroomId="room-a" canEdit api={api} />,
    );
    const family = await section('Family price');
    expect(within(family).queryByRole('button', { name: 'Change rate' })).toBeNull();
    await userEvent.click(within(family).getByRole('button', { name: 'End price' }));
    await userEvent.type(within(family).getByLabelText('Reason'), 'Use the tutor rule');
    await userEvent.click(
      within(family).getAllByRole('button', { name: 'End price' })[1]!,
    );

    await waitFor(() =>
      expect(api.endClassroomFamilyPrice).toHaveBeenCalledWith(
        'room-a',
        expect.objectContaining({ currency: 'USD', reason: 'Use the tutor rule' }),
      ),
    );
    // Reloaded so the ended price and its history row show.
    await waitFor(() => expect(api.classroomBilling).toHaveBeenCalledTimes(2));
  });

  it('points to family discounts when the classroom has no price of its own', async () => {
    const api = fakeApi({
      ...billing,
      rates: { ...billing.rates!, familyPrice: { current: null, upcoming: null } },
    });
    render(
      <ClassroomBillingPanel orgId="org-1" classroomId="room-a" canEdit api={api} />,
    );
    const family = await section('Family price');
    expect(
      within(family).getByText('Families pay $50.00 an hour for this tutor now.'),
    ).toBeInTheDocument();
    expect(within(family).getByText(/give them a discount instead/)).toBeInTheDocument();
    expect(within(family).queryByRole('button')).toBeNull();
  });

  it("records the tutor's agreement with a classroom rate", async () => {
    const api = fakeApi();
    render(
      <ClassroomBillingPanel orgId="org-1" classroomId="room-a" canEdit api={api} />,
    );
    const pay = await section('Tutor pay');
    await userEvent.click(within(pay).getByRole('button', { name: 'Change rate' }));
    await userEvent.type(within(pay).getByLabelText('New rate (USD)'), '45');
    await userEvent.type(
      within(pay).getByLabelText('Agreement with tutor'),
      'Agreed by email',
    );
    await userEvent.type(within(pay).getByLabelText('Reason'), 'Exam prep');
    await userEvent.click(within(pay).getByRole('button', { name: 'Save rate' }));

    await waitFor(() =>
      expect(api.setClassroomRate).toHaveBeenCalledWith(
        'room-a',
        expect.objectContaining({
          amount: 4500,
          tutorAgreement: 'Agreed by email',
          reason: 'Exam prep',
        }),
      ),
    );
  });

  it('is read-only without billing.settings', async () => {
    render(
      <ClassroomBillingPanel
        orgId="org-1"
        classroomId="room-a"
        canEdit={false}
        api={fakeApi()}
      />,
    );
    await section('Family price');
    expect(screen.getByText(/can see this classroom’s billing/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change rate' })).not.toBeInTheDocument();
  });

  it('explains a classroom no family has booked', async () => {
    render(
      <ClassroomBillingPanel
        orgId="org-1"
        classroomId="room-a"
        canEdit
        api={fakeApi({
          ...billing,
          enrollment: null,
          tutor: null,
          rates: null,
          history: [],
        })}
      />,
    );
    expect(await screen.findByText('Not in billing yet')).toBeInTheDocument();
    expect(screen.getByText(/Add a tutor to this classroom/)).toBeInTheDocument();
    expect(screen.getByText('No changes yet')).toBeInTheDocument();
    expect(
      screen.queryByText('Family price', { selector: 'h3' }),
    ).not.toBeInTheDocument();
  });
});
