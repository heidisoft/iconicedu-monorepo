import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { TutorBookingApi } from '@iconicedu/web/lib/booking/tutor-booking.api';
import { CancellationTermsPanel } from './cancellation-terms-panel';
import { AvailabilityPanel, AwayTimesPanel, RatesPanel } from './teaching-screen';

function apiThat(answer: () => Promise<never>) {
  return {
    calendar: vi.fn(answer),
    listAway: vi.fn(answer),
    priceTable: vi.fn(answer),
    priceTableClasses: vi.fn(answer),
    payRequest: vi.fn(answer),
    payOptions: vi.fn(answer),
    cancellationTerms: vi.fn(answer),
  } as unknown as TutorBookingApi;
}

describe.each([
  ['availability', AvailabilityPanel],
  ['away times', AwayTimesPanel],
  ['rates', RatesPanel],
  ['cancellation terms', CancellationTermsPanel],
])('%s while loading', (name, Panel) => {
  it('shows its skeleton until the data arrives', () => {
    render(<Panel api={apiThat(() => new Promise<never>(() => {}))} />);
    expect(screen.getByText(`Loading ${name}…`)).toBeInTheDocument();
  });

  it('replaces the skeleton with the error when the load fails', async () => {
    render(<Panel api={apiThat(() => Promise.reject(new Error('offline')))} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(`Loading ${name}…`)).toBeNull();
  });
});
