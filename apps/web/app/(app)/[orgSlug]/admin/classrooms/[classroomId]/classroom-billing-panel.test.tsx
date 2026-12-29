import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  ClassroomBillingVM,
  PaymentOptionSwitchPreviewVM,
} from '@iconicedu/shared-types';

import { ClassroomBillingPanel } from './classroom-billing-panel';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import type { TutorRatesAdminApi } from '@iconicedu/web/lib/booking/tutor-booking.api';

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const billing: ClassroomBillingVM = {
  classroomId: 'room-a',
  asOf: '2026-12-20',
  priceable: true,
  group: false,
  showsFamilyPrices: true,
  baseMinutes: 60,
  students: [
    {
      learnerProfileId: 'mia',
      learnerName: 'Mia',
      gradeId: 'grade_6',
      billingCurrency: 'USD',
      tutorHourly: { amountMinor: 4000, source: 'classroom' },
      agreedHourlyMinor: 5000,
      usualHourlyMinor: 5200,
      enrollment: {
        id: 'enrollment-a',
        status: 'active',
        familyId: 'family-a',
        familyName: 'Rivera family',
        learnerName: 'Mia',
        subject: 'Maths',
        paymentOption: 'pay_after',
        upcomingPaymentOption: null,
        paymentAllowance: { weeks: 1, source: 'academy' },
        billingStartDate: '2026-12-01',
      },
      tutorPay: { current: null, upcoming: null },
      familyPrice: { current: null, upcoming: null },
      hourlyPrice: {
        familyMinor: 5500,
        tutorPayMinor: 4000,
        marginMinor: 1500,
        source: 'classroom_family_price',
      },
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
  },
  familyPrices: [
    {
      currency: 'USD',
      price: {
        current: { amountMinor: 5500, effectiveFrom: '2026-12-01' },
        upcoming: null,
      },
    },
  ],
  subjectRate: { amountMinor: 3500, effectiveFrom: '2026-06-01' },
  hourlyPrice: null,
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
    expect(within(prices).getByText(/The academy keeps \$15\.00/)).toBeInTheDocument();
    expect(
      within(prices).getByText(/The usual price is now \$52\.00/),
    ).toBeInTheDocument();

    const student = await section('Student');
    expect(
      within(student).getByText(
        'Rivera family · Maths · Grade 6 · Postpaid monthly · billing since 2026-12-01',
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
        familyPrices: [{ currency: 'USD', amountMinor: 7000 }],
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
          familyPrices: [{ currency: 'USD', amountMinor: 4800 }],
        }),
      ),
    );
  });

  it('prices a family in their own currency, with the tutor paid in another (ADR-043 §5)', async () => {
    const [mia] = billing.students;
    const none = { current: null, upcoming: null };
    const { api, prices } = await open({
      ...billing,
      rateCurrency: 'LKR',
      rates: { ...billing.rates!, academyRate: null },
      familyPrices: [{ currency: 'AUD', price: none }],
      students: [
        {
          ...mia!,
          billingCurrency: 'AUD',
          tutorHourly: { amountMinor: 240000, source: 'tutor' },
          agreedHourlyMinor: 6000,
          usualHourlyMinor: 6600,
          hourlyPrice: {
            familyMinor: 6000,
            tutorPayMinor: 1200,
            marginMinor: 4800,
            source: 'agreed_family_price',
            payCurrency: 'LKR',
            tutorPayLocalMinor: 240000,
            rate: '200',
            rateEstimated: true,
          },
        },
      ],
    });
    const family = within(prices).getByRole('group', { name: 'Family pays' });
    expect(within(family).getByText('A$60.00')).toBeInTheDocument();
    expect(within(family).getByText('Agreed at booking')).toBeInTheDocument();
    expect(within(prices).getByText(/200 LKR to 1 AUD, estimated/)).toBeInTheDocument();
    await userEvent.click(within(prices).getByRole('button', { name: 'Change prices' }));
    await userEvent.click(
      within(prices).getByRole('button', { name: /Use the usual price now, A\$66\.00/ }),
    );
    expect(
      within(prices).getByText(/tutor gets about A\$12\.00, the academy keeps A\$54\.00/),
    ).toBeInTheDocument();
    await userEvent.type(within(prices).getByLabelText(/^Reason/), 'Grade 7');
    await userEvent.click(within(prices).getByRole('button', { name: 'Save prices' }));
    await waitFor(() =>
      expect(api.setClassroomPrices).toHaveBeenCalledWith(
        'room-a',
        expect.objectContaining({
          familyPrices: [{ currency: 'AUD', amountMinor: 6600 }],
        }),
      ),
    );
    expect(api.setClassroomPrices!.mock.calls[0]![1]).not.toHaveProperty('tutorPay');
  });

  it('leaves the family side out for readers who may not see it', async () => {
    const { prices } = await open({
      ...billing,
      showsFamilyPrices: false,
      familyPrices: undefined,
      students: billing.students.map(
        ({
          learnerProfileId,
          learnerName,
          gradeId,
          enrollment,
          tutorPay,
          tutorHourly,
        }) => ({
          learnerProfileId,
          learnerName,
          gradeId,
          enrollment,
          tutorPay,
          tutorHourly,
          billingCurrency: 'USD',
        }),
      ),
    });
    expect(
      within(prices).getByRole('group', { name: 'Tutor is paid' }),
    ).toBeInTheDocument();
    expect(within(prices).queryByRole('group', { name: 'Family pays' })).toBeNull();
    expect(within(prices).queryByText(/academy keeps/)).toBeNull();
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

  describe('prepaid or postpaid', () => {
    const preview = (
      over: Partial<PaymentOptionSwitchPreviewVM> = {},
    ): PaymentOptionSwitchPreviewVM => ({
      enrollmentId: 'enrollment-a',
      classroomTitle: 'Mia · Maths',
      familyId: 'family-a',
      currency: 'USD',
      fromOption: 'pay_after',
      toOption: 'lesson_credit',
      effectiveFrom: '2027-01-01',
      releasedCreditMinor: 0,
      releasedLessonCount: 0,
      needsPayAfterConsent: false,
      refusal: null,
      history: [],
      ...over,
    });
    const withOption = (
      over: Partial<NonNullable<(typeof billing.students)[0]['enrollment']>>,
    ): ClassroomBillingVM => ({
      ...billing,
      students: [
        {
          ...billing.students[0]!,
          enrollment: { ...billing.students[0]!.enrollment!, ...over },
        },
      ],
    });
    const show = async (
      ops: ReturnType<typeof fakeOps>,
      view = billing,
      canSwitch = true,
    ) => {
      const api = fakeApi(view);
      render(
        <ClassroomBillingPanel
          orgId="org-1"
          classroomId="room-a"
          canEdit={false}
          canSwitch={canSwitch}
          api={api}
          ops={ops as unknown as BillingOperationsApi}
        />,
      );
      return { api, payment: await section('Prepaid or postpaid') };
    };
    const fakeOps = (result = preview()) => ({
      previewSwitch: vi.fn().mockResolvedValue(result),
      switchOption: vi.fn().mockResolvedValue(result),
      cancelLesson: vi.fn().mockResolvedValue({ cancellation: 'tutor', billable: false }),
      extraLessonOptions: vi
        .fn()
        .mockResolvedValue({ unavailable: 'not_active', options: [] }),
      overrideLesson: vi.fn().mockResolvedValue({}),
      overrideAllowance: vi.fn().mockResolvedValue({ allowanceWeeks: 0 }),
      lookups: vi.fn().mockResolvedValue({
        families: [
          {
            id: 'family-a',
            name: 'Rivera family',
            guardians: [{ id: 'guardian-a', name: 'Lena Rivera' }],
            learners: [],
          },
        ],
        enrollments: [],
        subjects: [],
        tutors: [],
        classrooms: [],
      }),
    });

    it('makes one class prepaid from the suggested date and shows it is set', async () => {
      const ops = fakeOps();
      const { api, payment } = await show(ops);
      expect(within(payment).getByText('Postpaid monthly')).toBeInTheDocument();
      await userEvent.click(
        within(payment).getByRole('button', { name: 'Change how Mia is paid' }),
      );
      const from = within(payment).getByLabelText(/Prepaid credit from/);
      await waitFor(() => expect(from).toHaveValue('2027-01-01'));
      expect(ops.previewSwitch).toHaveBeenCalledTimes(1);
      expect(within(payment).queryByLabelText(/Paying guardian/)).toBeNull();

      api.classroomBilling.mockResolvedValue(
        withOption({
          upcomingPaymentOption: {
            option: 'lesson_credit',
            effectiveFrom: '2027-01-01',
          },
        }),
      );
      await userEvent.type(within(payment).getByLabelText(/Reason/), 'Family asked');
      await userEvent.click(
        within(payment).getByRole('button', { name: 'Change to prepaid credit' }),
      );
      expect(ops.switchOption).toHaveBeenCalledWith('enrollment-a', {
        toOption: 'lesson_credit',
        effectiveFrom: '2027-01-01',
        reason: 'Family asked',
        operationKey: expect.stringMatching(/^switch:/),
      });
      expect(
        await screen.findByText(/from 2027-01-01\. The family has been told/),
      ).toBeInTheDocument();
      expect(
        await within(payment).findByText('Prepaid credit from 2027-01-01'),
      ).toBeInTheDocument();
      expect(within(payment).queryByLabelText(/Reason/)).toBeNull();
    });

    it('asks for the paying guardian and terms to make a class postpaid', async () => {
      const ops = fakeOps(
        preview({
          fromOption: 'lesson_credit',
          toOption: 'pay_after',
          needsPayAfterConsent: true,
          releasedCreditMinor: 9000,
          releasedLessonCount: 2,
        }),
      );
      const { payment } = await show(ops, withOption({ paymentOption: 'lesson_credit' }));
      await userEvent.click(
        within(payment).getByRole('button', { name: 'Change how Mia is paid' }),
      );
      expect(
        await within(payment).findByText(/\$90\.00 set aside for 2 lessons goes back/),
      ).toBeInTheDocument();
      await within(payment).findByRole('option', { name: 'Lena Rivera' });
      await userEvent.selectOptions(
        within(payment).getByLabelText(/Paying guardian/),
        'guardian-a',
      );
      await userEvent.type(
        within(payment).getByLabelText(/Accepted terms version/),
        'terms-1',
      );
      await userEvent.type(within(payment).getByLabelText(/Reason/), 'Agreed by phone');
      await userEvent.click(
        within(payment).getByRole('button', { name: 'Change to postpaid monthly' }),
      );
      expect(ops.switchOption).toHaveBeenCalledWith(
        'enrollment-a',
        expect.objectContaining({
          toOption: 'pay_after',
          payingGuardianAccountId: 'guardian-a',
          acceptedTermsVersion: 'terms-1',
        }),
      );
    });

    it('says why a date cannot be used and does not send it', async () => {
      const ops = fakeOps(preview({ refusal: 'later_switch_exists' }));
      const { payment } = await show(ops);
      await userEvent.click(
        within(payment).getByRole('button', { name: 'Change how Mia is paid' }),
      );
      expect(await within(payment).findByRole('alert')).toHaveTextContent(
        'Choose a date after it',
      );
      expect(
        within(payment).getByRole('button', { name: 'Change to prepaid credit' }),
      ).toBeDisabled();
    });

    it('only shows the option without billing.operate', async () => {
      const { payment } = await show(fakeOps(), billing, false);
      expect(within(payment).getByText('Postpaid monthly')).toBeInTheDocument();
      expect(within(payment).queryByRole('button')).toBeNull();
    });

    it('cannot change a paused class', async () => {
      const { payment } = await show(fakeOps(), withOption({ status: 'paused' }));
      expect(within(payment).queryByRole('button')).toBeNull();
    });

    it('sets how long a prepaid student may join unpaid, for the class or the family', async () => {
      const ops = fakeOps();
      const { api } = await show(
        ops,
        withOption({
          paymentOption: 'lesson_credit',
          paymentAllowance: { weeks: 2, source: 'family' },
        }),
      );
      expect(screen.getByText(/Now 2 weeks, set for this family\./)).toBeInTheDocument();
      const form = screen
        .getByRole('button', { name: 'Set allowance' })
        .closest('form') as HTMLElement;
      expect(within(form).getByLabelText(/Weeks/)).toHaveValue('2');
      await userEvent.selectOptions(within(form).getByLabelText(/Weeks/), '0');
      await userEvent.type(within(form).getByLabelText(/Reason/), 'Pay first');
      await userEvent.click(within(form).getByRole('button', { name: 'Set allowance' }));
      expect(ops.overrideAllowance).toHaveBeenLastCalledWith({
        enrollmentId: 'enrollment-a',
        allowanceWeeks: 0,
        reason: 'Pay first',
      });
      expect(await screen.findByText('Allowance set to 0 weeks.')).toBeInTheDocument();
      await waitFor(() => expect(api.classroomBilling).toHaveBeenCalledTimes(2));

      await userEvent.selectOptions(within(form).getByLabelText('For'), 'family');
      await userEvent.click(within(form).getByRole('button', { name: 'Set allowance' }));
      expect(ops.overrideAllowance).toHaveBeenLastCalledWith(
        expect.objectContaining({ familyId: 'family-a' }),
      );
    });

    it('leaves the unpaid allowance out for a postpaid class', async () => {
      await show(fakeOps());
      expect(screen.queryByText('Unpaid lesson allowance')).toBeNull();
    });

    it("changes a lesson of the class's only student without looking them up", async () => {
      const ops = fakeOps();
      const { api } = await show(ops);
      expect(screen.getByRole('heading', { name: 'Class changes' })).toBeInTheDocument();
      expect(screen.queryByLabelText(/^(Enrollment|Student)/)).toBeNull();
      const form = screen.getByRole('form', { name: 'Change one lesson' });
      await userEvent.type(
        within(form).getByLabelText(/Lesson start/),
        '2027-01-05T17:00',
      );
      await userEvent.selectOptions(
        within(form).getByLabelText('What happened'),
        'cancel_tutor',
      );
      await userEvent.type(within(form).getByLabelText(/Reason/), 'Tutor is ill');
      await userEvent.click(
        within(form).getByRole('button', { name: 'Record lesson change' }),
      );
      expect(ops.cancelLesson).toHaveBeenCalledWith(
        'enrollment-a',
        expect.objectContaining({ cancelledBy: 'tutor' }),
      );
      // The class is read again, and the result stays on screen.
      await waitFor(() => expect(api.classroomBilling).toHaveBeenCalledTimes(2));
      expect(router.refresh).toHaveBeenCalled();
      expect(screen.getByText(/Lesson cancelled by the tutor/)).toBeInTheDocument();
      // The academy's own adjustments stay under Classroom tools.
      expect(screen.queryByText('Billing adjustments')).toBeNull();

      const extra = screen.getByRole('form', { name: 'Book an extra lesson' });
      await userEvent.click(within(extra).getByRole('button', { name: 'Find times' }));
      expect(ops.extraLessonOptions).toHaveBeenCalledWith('enrollment-a');
    });

    it('asks which student in a group class', async () => {
      const [mia] = billing.students;
      await show(fakeOps(), {
        ...billing,
        group: true,
        students: [
          mia!,
          {
            ...mia!,
            learnerProfileId: 'theo',
            learnerName: 'Theo',
            enrollment: { ...mia!.enrollment!, id: 'enrollment-b', status: 'withdrawn' },
          },
        ],
      });
      const form = screen.getByRole('form', { name: 'Change one lesson' });
      expect(
        within(within(form).getByLabelText(/Student/))
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual(['Choose…', 'Mia', 'Theo (withdrawn)']);
    });

    it('hides class changes without billing.operate', async () => {
      await show(fakeOps(), billing, false);
      expect(screen.queryByRole('heading', { name: 'Class changes' })).toBeNull();
    });
  });
});
