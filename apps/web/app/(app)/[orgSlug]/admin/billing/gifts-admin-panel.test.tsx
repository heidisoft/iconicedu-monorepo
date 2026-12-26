import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { GiftAdminVM, GiftsToPassOnVM, TutorGiftVM } from '@iconicedu/shared-types';

import { GiftsAdminPanel } from './gifts-admin-panel';
import type { StaffGiftsApi } from '@iconicedu/web/lib/gifts/gifts.api';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const admin: GiftAdminVM = {
  settings: {
    enabled: true,
    currency: 'USD',
    presetAmountsMinor: [1000, 2500],
    minAmountMinor: 500,
    maxAmountMinor: 50000,
    feeBasisPoints: 290,
    feeFixedMinor: 30,
  },
  moments: [],
};

const gift: TutorGiftVM = {
  id: 'gift-1',
  status: 'paid',
  currency: 'USD',
  giftMinor: 2500,
  feeMinor: 103,
  cardDesign: 'festive',
  message: 'Thank you!',
  fromName: 'Nethmi',
  giverName: 'Dilani',
  tutorProfileId: 'tutor-1',
  tutorName: 'Ms Kumari',
  momentTitle: null,
  createdAt: '2026-12-20T10:00:00Z',
  paidAt: '2026-12-20T10:01:00Z',
  thankYouNote: null,
  thankedAt: null,
  passedOnAt: null,
};

const owed: GiftsToPassOnVM = {
  currency: 'USD',
  tutors: [
    { tutorProfileId: 'tutor-1', tutorName: 'Ms Kumari', owedMinor: 2500, giftCount: 1 },
  ],
  gifts: [gift],
};

function api(overrides: Partial<StaffGiftsApi> = {}): StaffGiftsApi {
  return {
    admin: vi.fn().mockResolvedValue(admin),
    updateSettings: vi.fn().mockResolvedValue(admin),
    saveMoment: vi.fn().mockResolvedValue(admin),
    removeMoment: vi.fn().mockResolvedValue(admin),
    toPassOn: vi.fn().mockResolvedValue(owed),
    markPassedOn: vi.fn().mockResolvedValue({ ...owed, tutors: [], gifts: [] }),
    ...overrides,
  };
}

describe('GiftsAdminPanel', () => {
  it('saves amounts and the fee in minor units', async () => {
    const user = userEvent.setup();
    const staff = api();
    render(<GiftsAdminPanel orgId="org-1" canSettings canClose giftsApi={staff} />);
    const fee = await screen.findByLabelText('Processing fee (%)');
    await user.clear(fee);
    await user.type(fee, '3.5');
    await user.click(screen.getByRole('button', { name: 'Save gift settings' }));
    await waitFor(() =>
      expect(staff.updateSettings).toHaveBeenCalledWith({
        enabled: true,
        presetAmountsMinor: [1000, 2500],
        minAmountMinor: 500,
        maxAmountMinor: 50000,
        feeBasisPoints: 350,
        feeFixedMinor: 30,
      }),
    );
  });

  it('adds a moment from a suggestion', async () => {
    const user = userEvent.setup();
    const staff = api();
    render(<GiftsAdminPanel orgId="org-1" canSettings canClose giftsApi={staff} />);
    await user.click(await screen.findByRole('button', { name: 'Vesak' }));
    await user.type(screen.getByLabelText(/^From/), '2027-05-01');
    await user.type(screen.getByLabelText(/^To/), '2027-05-15');
    await user.click(screen.getByRole('button', { name: 'Add moment' }));
    await waitFor(() =>
      expect(staff.saveMoment).toHaveBeenCalledWith({
        title: 'Vesak',
        prompt: undefined,
        startsOn: '2027-05-01',
        endsOn: '2027-05-15',
      }),
    );
  });

  it('marks chosen gifts as passed on', async () => {
    const user = userEvent.setup();
    const staff = api();
    render(<GiftsAdminPanel orgId="org-1" canSettings canClose giftsApi={staff} />);
    await user.click(
      await screen.findByRole('checkbox', { name: 'Gift from Nethmi to Ms Kumari' }),
    );
    await user.type(screen.getByLabelText('Note'), 'January transfer');
    await user.click(screen.getByRole('button', { name: 'Mark passed on' }));
    await waitFor(() =>
      expect(staff.markPassedOn).toHaveBeenCalledWith({
        giftIds: ['gift-1'],
        note: 'January transfer',
      }),
    );
    expect(await screen.findByText('Every gift has been passed on.')).toBeInTheDocument();
  });

  it('reads only, without settings or month-end permissions', async () => {
    render(
      <GiftsAdminPanel
        orgId="org-1"
        canSettings={false}
        canClose={false}
        giftsApi={api()}
      />,
    );
    expect(await screen.findByText('Ms Kumari')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save gift settings' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Mark passed on' }),
    ).not.toBeInTheDocument();
  });
});
