import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTOPAY_CONSENT_TEXT,
  BILLING_COPY,
  type FamilyBillingAccountVM,
  type FamilyBillingSummaryVM,
} from '@iconicedu/shared-types';

import { FamilyBillingScreen } from '@iconicedu/web/app/(app)/[orgSlug]/billing/family-billing-screen';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import type { familyBillingApi } from '@iconicedu/web/lib/billing/family-billing.api';

const { replaceMock, searchParams } = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  searchParams: { value: new URLSearchParams() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => searchParams.value,
}));

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

// Stripe's form is an iframe; here it is ready to pay and always accepts.
vi.mock('@stripe/stripe-js', () => ({ loadStripe: () => Promise.resolve({}) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => children,
  PaymentElement: () => <div>Card details</div>,
  useCheckoutElements: () => ({
    type: 'success',
    checkout: {
      email: 'parent@example.invalid',
      canConfirm: true,
      confirm: () => Promise.resolve({ type: 'success' }),
    },
  }),
}));

type Api = ReturnType<typeof familyBillingApi>;

function account(
  overrides: Partial<FamilyBillingAccountVM> = {},
): FamilyBillingAccountVM {
  return {
    currency: 'USD',
    availableCreditMinor: 500,
    promoCreditMinor: 0,
    reservedCreditMinor: 4500,
    totalDueMinor: 17000,
    openItems: [
      {
        kind: 'owed_lesson',
        id: 'owed-1',
        outstandingMinor: 4000,
        dueDate: '2026-12-15',
        description: 'Maya: lesson on 2026-12-15',
      },
      {
        kind: 'document',
        id: 'doc-1',
        outstandingMinor: 13000,
        dueDate: '2027-01-01',
        description: 'January 2027 top-up #1',
      },
    ],
    documents: [],
    payments: [],
    savedCard: null,
    ...overrides,
  };
}

function summary(
  overrides: Partial<FamilyBillingSummaryVM> = {},
): FamilyBillingSummaryVM {
  return {
    familyId: 'family-1',
    onlinePayments: true,
    classrooms: [
      {
        enrollmentId: 'enrollment-1',
        classroomId: 'room-1',
        classroomTitle: 'Algebra with Sam',
        learnerName: 'Maya',
        currency: 'USD',
        paymentOption: 'lesson_credit',
        status: 'active',
      },
    ],
    accounts: [account()],
    ...overrides,
  };
}

function fakeApi(overrides: Partial<Api> = {}): Api {
  return {
    // ADR-035: only the academy currency, so the currency card stays hidden.
    billingCurrency: vi
      .fn()
      .mockResolvedValue({ currency: 'USD', options: ['USD'], blockedBy: [] }),
    myFamilies: vi.fn().mockResolvedValue({
      families: [{ familyId: 'family-1', displayName: 'Lee', canManageBilling: true }],
    }),
    summary: vi.fn().mockResolvedValue(summary()),
    document: vi.fn(),
    quote: vi.fn().mockResolvedValue({
      currency: 'USD',
      items: [],
      totalMinor: 17000,
      quoteVersion: 'a'.repeat(64),
    }),
    pay: vi
      .fn()
      .mockResolvedValue({ kind: 'redirect', url: 'https://checkout.stripe.test/pay' }),
    saveCard: vi
      .fn()
      .mockResolvedValue({ kind: 'redirect', url: 'https://checkout.stripe.test/setup' }),
    setAutopay: vi.fn(),
    removeCard: vi.fn(),
    refunds: vi.fn().mockResolvedValue({ refunds: [] }),
    requestRefund: vi.fn().mockResolvedValue({}),
    introductoryGuarantee: vi.fn().mockResolvedValue({ available: false }),
    ...overrides,
  } as Api;
}

function renderScreen(api: Api, navigate = vi.fn()) {
  render(
    <FamilyBillingScreen orgId="org-1" orgSlug="iconic" api={api} navigate={navigate} />,
  );
  return navigate;
}

describe('FamilyBillingScreen', () => {
  it('ends a class after its free lesson only once the guardian confirms', async () => {
    const useIntroductoryGuarantee = vi
      .fn()
      .mockResolvedValue({ refundMinor: 4500, currency: 'USD', refundRequested: true });
    const api = fakeApi({
      introductoryGuarantee: vi.fn().mockResolvedValue({
        available: true,
        availableUntil: '2027-01-12T17:00:00.000Z',
        refundMinor: 4500,
        currency: 'USD',
      }),
      useIntroductoryGuarantee,
    });
    render(<FamilyBillingScreen orgId="org-1" orgSlug="iconic" api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: 'End this class' }));
    expect(screen.getByText(/asks the academy to refund \$45\.00/)).toBeInTheDocument();
    expect(useIntroductoryGuarantee).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, end this class' }));
    expect(
      await screen.findByText(/Your \$45\.00 refund request was sent/),
    ).toBeInTheDocument();
    expect(useIntroductoryGuarantee).toHaveBeenCalledWith(
      'family-1',
      'enrollment-1',
      expect.any(String),
    );
  });

  beforeEach(() => {
    replaceMock.mockReset();
    searchParams.value = new URLSearchParams();
  });

  it('explains the credit in plain words, with the details on request', async () => {
    const api = fakeApi({
      summary: vi.fn().mockResolvedValue(
        summary({
          accounts: [account({ availableCreditMinor: 5_000, promoCreditMinor: 4_000 })],
          classrooms: [{ ...summary().classrooms[0]!, lessonPriceMinor: 4_500 }],
        }),
      ),
    });
    renderScreen(api);

    const credit = await screen.findByRole('region', { name: 'Lesson credit' });
    expect(within(credit).getByText('$90.00')).toBeInTheDocument();
    expect(within(credit).getByText('Enough for about 2 lessons')).toBeInTheDocument();
    expect(within(credit).getByText(BILLING_COPY.credit)).toBeInTheDocument();
    const rows = within(credit).getAllByRole('definition');
    expect(rows.map((row) => row.textContent)).toEqual(['$45.00', '$50.00', '$40.00']);
    expect(within(credit).getByText(/can’t be refunded/)).toBeInTheDocument();

    expect(within(credit).queryByText('Why you keep a month of credit')).toBeNull();
    const how = within(credit).getByRole('button', { name: 'How credit works' });
    await userEvent.click(how);
    expect(how).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(credit).getByText('Why you keep a month of credit'),
    ).toBeInTheDocument();
    expect(within(credit).getByText(/Credit never expires/)).toBeInTheDocument();
  });

  it('says what is owed, by when and for what, and pays it all through Stripe', async () => {
    const api = fakeApi();
    const navigate = renderScreen(api);

    const due = await screen.findByRole('region', { name: 'You have $170.00 to pay' });
    // The earliest due date, wherever it is in the list.
    expect(within(due).getAllByText(/Dec 15, 2026/)[0]).toBeInTheDocument();
    expect(within(due).getByText('Maya: lesson on 2026-12-15')).toBeInTheDocument();
    expect(within(due).getByText('January 2027 top-up #1')).toBeInTheDocument();

    await userEvent.click(within(due).getByRole('button', { name: /Pay all due/ }));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.test/pay'),
    );
    expect(api.quote).toHaveBeenCalledWith('family-1', 'USD', { payAll: true });
    expect(api.pay).toHaveBeenCalledWith('family-1', {
      currency: 'USD',
      selection: { payAll: true },
      quoteVersion: 'a'.repeat(64),
      returnPath: '/iconic/billing',
      // Ticked unless the family says otherwise.
      saveCard: true,
      autopayConsentText: AUTOPAY_CONSENT_TEXT,
      ui: 'in_page',
    });
  });

  it('pays without keeping the card or autopay once that is unticked', async () => {
    const api = fakeApi();
    renderScreen(api);
    const due = await screen.findByRole('region', { name: 'You have $170.00 to pay' });
    await userEvent.click(within(due).getByRole('checkbox', { name: 'Save this card' }));
    expect(
      within(due).getByRole('checkbox', { name: 'Pay my bills automatically' }),
    ).not.toBeChecked();
    await userEvent.click(within(due).getByRole('button', { name: /Pay all due/ }));
    await waitFor(() =>
      expect(api.pay).toHaveBeenCalledWith('family-1', {
        currency: 'USD',
        selection: { payAll: true },
        quoteVersion: 'a'.repeat(64),
        returnPath: '/iconic/billing',
        ui: 'in_page',
      }),
    );
  });

  it('takes the payment in the card that asked for it, then shows what changed', async () => {
    const paidUp = summary({ accounts: [account({ totalDueMinor: 0, openItems: [] })] });
    const api = fakeApi({
      summary: vi.fn().mockResolvedValueOnce(summary()).mockResolvedValue(paidUp),
      pay: vi.fn().mockResolvedValue({
        kind: 'in_page',
        sessionId: 'cs_1',
        clientSecret: 'cs_1_secret',
        publishableKey: 'pk_test',
        stripeAccount: null,
      }),
      checkoutState: vi
        .fn()
        .mockResolvedValue({ kind: 'payment', state: 'settled', bookingOutcome: null }),
    });
    renderScreen(api);
    const due = await screen.findByRole('region', { name: 'You have $170.00 to pay' });
    await userEvent.click(within(due).getByRole('button', { name: /Pay all due/ }));
    const pay = await within(due).findByRole('button', { name: 'Pay $170.00 now' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(due).queryByRole('button', { name: /Pay all due/ })).toBeNull();
    await userEvent.click(pay);
    expect(await screen.findByText(BILLING_COPY.paidUp)).toBeInTheDocument();
  });

  it('says so when there is nothing to pay', async () => {
    renderScreen(
      fakeApi({
        summary: vi
          .fn()
          .mockResolvedValue(
            summary({ accounts: [account({ totalDueMinor: 0, openItems: [] })] }),
          ),
      }),
    );
    expect(await screen.findByText(BILLING_COPY.paidUp)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pay all due/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Book a class' })).toBeNull();
  });

  it('tells a family on autopay that they need to do nothing', async () => {
    renderScreen(
      fakeApi({
        summary: vi.fn().mockResolvedValue(
          summary({
            accounts: [
              account({
                openItems: [{ ...account().openItems[1]!, dueDate: '2099-01-01' }],
                totalDueMinor: 13_000,
                savedCard: {
                  id: 'card-1',
                  brand: 'visa',
                  last4: '4242',
                  expMonth: 4,
                  expYear: 2100,
                  autopay: true,
                  autopayPaused: false,
                },
              }),
            ],
          }),
        ),
      }),
    );
    expect(
      await screen.findByText(/Autopay takes \$130\.00 from your card on Jan 1, 2099/),
    ).toBeInTheDocument();
  });

  it('pays a single bill from the list', async () => {
    const api = fakeApi();
    renderScreen(api);
    // Owed lessons are always included, so only documents get their own Pay button.
    const payOnly = await screen.findAllByRole('button', { name: /^Pay only/ });
    expect(payOnly).toHaveLength(1);
    await userEvent.click(payOnly[0]!);
    await waitFor(() =>
      expect(api.quote).toHaveBeenCalledWith('family-1', 'USD', { itemIds: ['doc-1'] }),
    );
  });

  it('is about money only: lessons and classrooms are elsewhere (ADR-041)', async () => {
    renderScreen(fakeApi());
    await screen.findByRole('region', { name: 'Lesson credit' });
    expect(screen.queryByText('Algebra with Sam')).toBeNull();
    for (const name of [/Reschedule/, /Cancel/, /extra lesson/i])
      expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('reads what paid each lesson only when its tab opens', async () => {
    const creditHistory = vi
      .fn()
      .mockResolvedValue({ currency: 'USD', lessons: [], legacyPayments: [] });
    renderScreen(fakeApi({ creditHistory }));
    const tab = await screen.findByRole('tab', { name: 'Lessons paid' });
    expect(creditHistory).not.toHaveBeenCalled();
    await userEvent.click(tab);
    expect(
      await screen.findByText('Lessons show here once they are paid for.'),
    ).toBeInTheDocument();
    expect(creditHistory).toHaveBeenCalledWith('family-1', 'USD');
  });

  it('tells a guardian without billing permission who manages it', async () => {
    renderScreen(
      fakeApi({
        myFamilies: vi.fn().mockResolvedValue({
          families: [
            { familyId: 'family-1', displayName: 'Lee', canManageBilling: false },
          ],
        }),
      }),
    );
    expect(
      await screen.findByText('Billing is managed by another guardian in your family.'),
    ).toBeTruthy();
  });

  it('turns on autopay only after the guardian accepts the consent', async () => {
    const withCard = summary({
      accounts: [
        account({
          savedCard: {
            id: 'card-1',
            brand: 'visa',
            last4: '4242',
            expMonth: 4,
            expYear: 2030,
            autopay: false,
            autopayPaused: false,
          },
        }),
      ],
    });
    const api = fakeApi({
      summary: vi.fn().mockResolvedValue(withCard),
      setAutopay: vi.fn().mockResolvedValue(withCard),
    });
    renderScreen(api);
    await userEvent.click(
      await screen.findByRole('switch', { name: 'Autopay for bills' }),
    );
    const turnOn = screen.getByRole('button', { name: 'Turn on autopay' });
    expect(screen.getByText('VISA ending 4242 · expires 04/2030')).toBeTruthy();
    expect((turnOn as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox', { name: AUTOPAY_CONSENT_TEXT }));
    await userEvent.click(turnOn);
    await waitFor(() =>
      expect(api.setAutopay).toHaveBeenCalledWith('family-1', {
        currency: 'USD',
        enabled: true,
        consentText: AUTOPAY_CONSENT_TEXT,
      }),
    );
  });

  it('requests a refund of no more than the paid credit available', async () => {
    const api = fakeApi();
    renderScreen(api);
    await userEvent.click(await screen.findByRole('button', { name: 'Get a refund' }));
    const amount = screen.getByLabelText('Amount');
    const submit = screen.getByRole('button', { name: 'Request refund' });
    await userEvent.type(amount, '6');
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await userEvent.clear(amount);
    await userEvent.type(amount, '5');
    await userEvent.click(submit);
    await waitFor(() =>
      expect(api.requestRefund).toHaveBeenCalledWith('family-1', {
        currency: 'USD',
        amountMinor: 500,
        reason: undefined,
      }),
    );
  });

  it('shows an empty state when booking is off for the organization', async () => {
    renderScreen(
      fakeApi({
        myFamilies: vi.fn().mockRejectedValue(new ApiHttpError(404, 'Not found')),
      }),
    );
    expect(await screen.findByText(/There is nothing to bill yet/)).toBeTruthy();
  });

  it('clears the Stripe return marker after a payment', async () => {
    searchParams.value = new URLSearchParams('payment=success');
    renderScreen(fakeApi());
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/iconic/billing'));
  });

  it('opens on the family and items from a notice, preselected for payment (TASK-025)', async () => {
    searchParams.value = new URLSearchParams('family=family-2&items=doc-1');
    const api = fakeApi({
      myFamilies: vi.fn().mockResolvedValue({
        families: [
          { familyId: 'family-1', displayName: 'Lee', canManageBilling: true },
          { familyId: 'family-2', displayName: 'Park', canManageBilling: true },
        ],
      }),
    });
    const navigate = renderScreen(api);

    const pay = await screen.findByRole('button', {
      name: 'Pay the items from your notice · $130.00',
    });
    expect(api.summary).toHaveBeenCalledWith('family-2');
    // The notice's item is marked.
    expect(
      screen.getByText('January 2027 top-up #1').closest('li')?.dataset.preselected,
    ).toBe('true');
    await userEvent.click(pay);
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(api.quote).toHaveBeenCalledWith('family-2', 'USD', { itemIds: ['doc-1'] });
  });

  it('shows what the classroom it was opened from costs, and only that one (TASK-022)', async () => {
    searchParams.value = new URLSearchParams('family=family-1&classroom=room-1');
    const api = fakeApi({
      summary: vi.fn().mockResolvedValue(
        summary({
          classrooms: [
            {
              enrollmentId: 'enrollment-1',
              classroomId: 'room-1',
              classroomTitle: 'Algebra with Sam',
              learnerName: 'Maya',
              currency: 'USD',
              paymentOption: 'lesson_credit',
              status: 'active',
              lessonPriceMinor: 4500,
              reservedCreditMinor: 4500,
              openMinor: 13000,
              openDocumentIds: ['doc-1'],
            },
          ],
        }),
      ),
    });
    renderScreen(api);

    const card = await screen.findByRole('region', {
      name: 'Billing for Algebra with Sam',
    });
    expect(
      within(card).getByText(
        'Lesson credit · $45.00 a lesson · $45.00 set aside · $130.00 on open bills',
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Pay for this classroom' }));
    await waitFor(() =>
      expect(api.quote).toHaveBeenCalledWith('family-1', 'USD', { itemIds: ['doc-1'] }),
    );
  });
});
