import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GiftOptionsVM, TutorGiftVM } from '@iconicedu/shared-types';

import { GiftsScreen } from '@iconicedu/web/app/(app)/[orgSlug]/gifts/gifts-screen';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import type { GiftsApi } from '@iconicedu/web/lib/gifts/gifts.api';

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

const options: GiftOptionsVM = {
  settings: {
    enabled: true,
    currency: 'USD',
    presetAmountsMinor: [1000, 2500, 5000],
    minAmountMinor: 500,
    maxAmountMinor: 50000,
    feeBasisPoints: 290,
    feeFixedMinor: 30,
  },
  moment: {
    id: 'moment-1',
    title: 'Christmas',
    prompt: 'Thank your tutor this Christmas',
    startsOn: '2026-12-01',
    endsOn: '2026-12-31',
  },
  tutors: [
    {
      tutorProfileId: 'tutor-1',
      displayName: 'Ms Kumari',
      avatarUrl: null,
      learners: [{ profileId: 'child-1', displayName: 'Nethmi' }],
      classroomTitles: ['English with Ms Kumari'],
    },
  ],
};

function gift(overrides: Partial<TutorGiftVM> = {}): TutorGiftVM {
  return {
    id: 'gift-1',
    status: 'paid',
    currency: 'USD',
    giftMinor: 2500,
    feeMinor: 103,
    cardDesign: 'festive',
    message: 'Thank you for helping Nethmi love reading.',
    fromName: 'Nethmi',
    giverName: 'Dilani',
    tutorProfileId: 'tutor-1',
    tutorName: 'Ms Kumari',
    momentTitle: 'Christmas',
    createdAt: '2026-12-20T10:00:00Z',
    paidAt: '2026-12-20T10:01:00Z',
    thankYouNote: null,
    thankedAt: null,
    passedOnAt: null,
    ...overrides,
  };
}

function api(overrides: Partial<GiftsApi> = {}): GiftsApi {
  return {
    options: vi.fn().mockResolvedValue(options),
    send: vi.fn(),
    checkoutState: vi.fn(),
    sent: vi.fn().mockResolvedValue([]),
    received: vi.fn().mockResolvedValue([]),
    thank: vi.fn(),
    ...overrides,
  };
}

describe('GiftsScreen', () => {
  beforeEach(() => {
    searchParams.value = new URLSearchParams();
    replaceMock.mockReset();
  });

  it('sends a card with the fee shown, and opens Stripe’s page when the API redirects', async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    const send = vi.fn().mockResolvedValue({
      giftId: 'gift-9',
      giftMinor: 2500,
      feeMinor: 103,
      totalMinor: 2603,
      currency: 'USD',
      checkout: { kind: 'redirect', url: 'https://checkout.stripe.test/s' },
    });
    render(
      <GiftsScreen
        orgId="org-1"
        orgSlug="academy"
        api={api({ send })}
        navigate={navigate}
      />,
    );

    expect(
      await screen.findByText('Thank your tutor this Christmas'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /send a gift/i }));
    await user.click(screen.getByRole('button', { name: 'Nethmi' }));
    // $25.00 is suggested; 2.9% + 30¢ is $1.03.
    expect(screen.getByText('$1.03')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your message'), 'Merry Christmas, Ms Kumari!');
    await user.click(screen.getByRole('button', { name: 'Send gift · $26.03' }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![0]).toMatchObject({
      tutorProfileId: 'tutor-1',
      learnerProfileId: 'child-1',
      giftMinor: 2500,
      cardDesign: 'festive',
      message: 'Merry Christmas, Ms Kumari!',
      ui: 'in_page',
      returnUrl: '/academy/gifts',
    });
    expect(send.mock.calls[0]![0].operationKey).toMatch(/^gift-/);
    expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.test/s');
  });

  it('asks the family to take contact details out of the card', async () => {
    const user = userEvent.setup();
    render(<GiftsScreen orgId="org-1" orgSlug="academy" api={api()} />);
    await user.click(await screen.findByRole('button', { name: /send a gift/i }));
    await user.type(screen.getByLabelText('Your message'), 'Call me on 077 123 4567');
    expect(screen.getByRole('alert')).toHaveTextContent(/leave out phone numbers/i);
    expect(screen.getByRole('button', { name: /^send gift/i })).toBeDisabled();
  });

  it('shows a child the cards and notes without a send option', async () => {
    render(
      <GiftsScreen
        orgId="org-1"
        orgSlug="academy"
        api={api({
          options: vi.fn().mockRejectedValue(new ApiHttpError(403, 'Only parents')),
          sent: vi.fn().mockResolvedValue([
            gift({
              feeMinor: null,
              thankYouNote: 'Nethmi, you made my year.',
              thankedAt: '2026-12-21T09:00:00Z',
            }),
          ]),
        })}
      />,
    );
    expect(await screen.findByText('Nethmi, you made my year.')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /send a gift/i }),
    ).not.toBeInTheDocument();
  });

  it('lets a tutor write back once, without the fee', async () => {
    searchParams.value = new URLSearchParams('tab=received');
    const user = userEvent.setup();
    const thank = vi.fn().mockResolvedValue(
      gift({
        feeMinor: null,
        thankYouNote: 'Thank you, Nethmi!',
        thankedAt: '2026-12-21T09:00:00Z',
      }),
    );
    render(
      <GiftsScreen
        orgId="org-1"
        orgSlug="academy"
        api={api({
          received: vi.fn().mockResolvedValue([gift({ feeMinor: null })]),
          thank,
        })}
      />,
    );
    expect(await screen.findByText(/will come with your next pay/)).toBeInTheDocument();
    expect(screen.queryByText(/processing\./)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Write back to Nethmi'), 'Thank you, Nethmi!');
    await user.click(screen.getByRole('button', { name: 'Send thank-you note' }));
    await waitFor(() =>
      expect(thank).toHaveBeenCalledWith('gift-1', 'Thank you, Nethmi!'),
    );
    expect(await screen.findByText('Thank you, Nethmi!')).toBeInTheDocument();
    expect(screen.queryByLabelText('Write back to Nethmi')).not.toBeInTheDocument();
  });
});
