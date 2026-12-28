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
  group: false,
  baseMinutes: 60,
  students: [
    {
      learnerProfileId: 'mia',
      learnerName: 'Mia',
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
      tutorPay: { current: null, upcoming: null },
      familyPrice: { current: null, upcoming: null },
      hourlyPrice: null,
    },
  ],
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
      learnerName: null,
    },
  ],
};

function fakeApi(result: ClassroomBillingVM = billing) {
  return {
    classroomBilling: vi.fn().mockResolvedValue(result),
    setClassroomPrices: vi.fn().mockResolvedValue({ ids: ['c-1'] }),
  } as unknown as TutorRatesAdminApi & Record<string, ReturnType<typeof vi.fn>>;
}

const section = async (title: string) =>
  (await screen.findByText(title, { selector: 'h3' })).closest(
    'div.space-y-3',
  ) as HTMLElement;

describe('ClassroomBillingPanel', () => {
  const open = async (view: ClassroomBillingVM = billing) => {
    const api = fakeApi(view);
    render(
      <ClassroomBillingPanel orgId="org-1" classroomId="room-a" canEdit api={api} />,
    );
    return { api, prices: await section('Prices for this class') };
  };
  const retype = async (field: HTMLElement, value: string) => {
    await userEvent.clear(field);
    if (value) await userEvent.type(field, value);
  };

  it('shows both prices in effect, who pays and the change history', async () => {
    const { api, prices } = await open();
    expect(api.classroomBilling).toHaveBeenCalledWith('room-a', expect.any(String));
    const pay = within(prices).getByRole('group', { name: 'Tutor is paid' });
    expect(within(pay).getByText('$40.00')).toBeInTheDocument();
    expect(within(pay).getByText('Set for this class')).toBeInTheDocument();
    const family = within(prices).getByRole('group', { name: 'Family pays' });
    expect(within(family).getByText('$55.00')).toBeInTheDocument();

    const student = await section('Student');
    expect(
      within(student).getByText(
        'Rivera family · Maths · Postpaid monthly · billing since 2026-12-01',
      ),
    ).toBeInTheDocument();
    expect(within(student).queryByRole('button')).toBeNull();

    const history = await section('History');
    expect(within(history).getByText('Family price')).toBeInTheDocument();
    expect(within(history).getByText('Agreed at enrollment')).toBeInTheDocument();
    expect(within(history).getByText(/^Sam · /)).toBeInTheDocument();
  });

  it('saves the tutor pay and the family price together, showing what is left', async () => {
    const { api, prices } = await open();
    await userEvent.click(within(prices).getByRole('button', { name: 'Change prices' }));
    const tutor = within(prices).getByLabelText(/^Tutor is paid \(USD/);
    const family = within(prices).getByLabelText(/^Family pays \(USD/);
    expect(tutor).toHaveValue('40.00');
    expect(family).toHaveValue('55.00');
    await retype(tutor, '45');
    await retype(family, '70');
    expect(
      within(prices).getByText(
        'For an hour: the family pays $70.00, the tutor gets $45.00, the academy keeps $25.00.',
      ),
    ).toBeInTheDocument();
    await userEvent.type(within(prices).getByLabelText(/^Reason/), 'Exam prep');
    await userEvent.click(within(prices).getByRole('button', { name: 'Save prices' }));
    await waitFor(() =>
      expect(api.setClassroomPrices).toHaveBeenCalledWith('room-a', {
        tutorPay: { currency: 'USD', amountMinor: 4500 },
        familyPrice: { currency: 'USD', amountMinor: 7000 },
        effectiveFrom: new Date().toISOString().slice(0, 10),
        reason: 'Exam prep',
        learnerProfileId: undefined,
      }),
    );
    // Reloaded so the new prices and their history rows show.
    await waitFor(() => expect(api.classroomBilling).toHaveBeenCalledTimes(2));
  });

  it('asks for a change, and refuses something that is not an amount', async () => {
    const { api, prices } = await open();
    await userEvent.click(within(prices).getByRole('button', { name: 'Change prices' }));
    await userEvent.type(within(prices).getByLabelText(/^Reason/), 'x');
    await userEvent.click(within(prices).getByRole('button', { name: 'Save prices' }));
    expect(
      screen.getByText('Change what the tutor is paid or the family pays first.'),
    ).toBeInTheDocument();
    await retype(within(prices).getByLabelText(/^Family pays \(USD/), 'seventy');
    await userEvent.click(within(prices).getByRole('button', { name: 'Save prices' }));
    expect(screen.getByText(/Enter amounts like 45\.00/)).toBeInTheDocument();
    expect(api.setClassroomPrices).not.toHaveBeenCalled();
  });

  it('warns when the academy would lose money on the class', async () => {
    const { prices } = await open();
    await userEvent.click(within(prices).getByRole('button', { name: 'Change prices' }));
    await retype(within(prices).getByLabelText(/^Family pays \(USD/), '30');
    expect(within(prices).getByText(/the academy loses \$10\.00/)).toBeInTheDocument();
  });

  it('sets one student’s own prices in a group class (ADR-042 §4)', async () => {
    const [mia] = billing.students;
    const { api, prices } = await open({
      ...billing,
      group: true,
      students: [
        mia!,
        {
          ...mia!,
          learnerProfileId: 'leo',
          learnerName: 'Leo',
          enrollment: { ...mia!.enrollment!, id: 'enrollment-b', familyName: 'Okafor' },
        },
        { ...mia!, learnerProfileId: 'zoe', learnerName: 'Zoe', enrollment: null },
      ],
    });
    await userEvent.click(within(prices).getByRole('button', { name: 'Change prices' }));
    expect(
      within(prices).getByText(/2 families pay \$110\.00, the tutor gets \$40\.00/),
    ).toBeInTheDocument();

    const students = await section('Students');
    const zoe = within(students).getByText('Zoe').closest('li') as HTMLElement;
    expect(within(zoe).getByText('Not in billing')).toBeInTheDocument();
    const leo = within(students).getByText('Leo').closest('li') as HTMLElement;
    expect(
      within(within(leo).getByRole('group', { name: 'Tutor is paid' })).getByText(
        'Share of the class',
      ),
    ).toBeInTheDocument();
    await userEvent.click(within(leo).getByRole('button', { name: 'Change prices' }));
    await retype(within(leo).getByLabelText(/^Family pays \(USD/), '48');
    await userEvent.type(within(leo).getByLabelText(/^Reason/), 'Sibling price');
    await userEvent.click(within(leo).getByRole('button', { name: 'Save prices' }));
    await waitFor(() =>
      expect(api.setClassroomPrices).toHaveBeenCalledWith(
        'room-a',
        expect.objectContaining({
          learnerProfileId: 'leo',
          familyPrice: { currency: 'USD', amountMinor: 4800 },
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
    await section('Prices for this class');
    expect(screen.getByText(/can see this classroom’s billing/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Change prices' }),
    ).not.toBeInTheDocument();
  });

  it('explains a classroom without a tutor or students', async () => {
    render(
      <ClassroomBillingPanel
        orgId="org-1"
        classroomId="room-a"
        canEdit
        api={fakeApi({ ...billing, students: [], tutor: null, rates: null, history: [] })}
      />,
    );
    expect(await screen.findByText('No students yet')).toBeInTheDocument();
    expect(screen.getByText(/Add a tutor to this classroom/)).toBeInTheDocument();
    expect(screen.getByText('No changes yet')).toBeInTheDocument();
    expect(screen.queryByText('Prices for this class')).not.toBeInTheDocument();
  });
});
