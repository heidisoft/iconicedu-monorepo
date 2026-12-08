import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ClassRequestAction } from '@iconicedu/ui-web';
import { ClassRequestBookingBoundary } from './class-request-booking-boundary';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

function renderBoundary(enabled: boolean, options: ReturnType<typeof vi.fn>) {
  render(
    <ClassRequestBookingBoundary
      enabled={enabled}
      orgId="org-1"
      bookPath="/acme/book"
      api={{ options }}
    >
      <ClassRequestAction
        orgSlug="acme"
        fallbackHref="/acme"
        canRequestClasses
        requestRole="parents"
        renderTrigger={({ openDialog }) => (
          <button type="button" onClick={openDialog}>
            trigger
          </button>
        )}
      />
    </ClassRequestBookingBoundary>,
  );
}

describe('ClassRequestBookingBoundary', () => {
  it('does not ask for booking options when booking is off', () => {
    const options = vi.fn();
    renderBoundary(false, options);
    expect(options).not.toHaveBeenCalled();
    expect(screen.getByText('trigger')).toBeTruthy();
  });

  it('loads the bookable subjects once booking is on', async () => {
    const options = vi.fn().mockResolvedValue({
      currency: 'USD',
      learners: [],
      subjects: [
        {
          subjectId: 's-1',
          name: 'Math',
          paymentOption: 'prepaid',
          trialPriceMinor: null,
        },
      ],
    });
    renderBoundary(true, options);
    await vi.waitFor(() => expect(options).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: 'trigger' }));
    expect(await screen.findByRole('link', { name: 'Math' })).toHaveAttribute(
      'href',
      '/acme/book?subject=s-1',
    );
  });

  it('keeps the request flow when the options cannot be read', async () => {
    const options = vi.fn().mockRejectedValue(new Error('forbidden'));
    renderBoundary(true, options);
    await vi.waitFor(() => expect(options).toHaveBeenCalled());
    expect(screen.getByText('trigger')).toBeTruthy();
  });
});
