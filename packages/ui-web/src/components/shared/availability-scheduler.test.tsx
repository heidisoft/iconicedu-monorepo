import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_DAY_AVAILABILITY } from '@iconicedu/shared-types';

import { AvailabilityScheduler, describeDay } from './availability-scheduler';

const value = { ...EMPTY_DAY_AVAILABILITY, Mon: [9, 10], Wed: [6, 7, 8, 14] };

describe('AvailabilityScheduler', () => {
  it('shows the chosen day as a selected tab with its own summary', async () => {
    const user = userEvent.setup();
    render(<AvailabilityScheduler value={value} />);

    expect(screen.getByRole('tab', { name: /Mon/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('heading', { name: 'Monday' })).toBeInTheDocument();
    expect(screen.getByText('2 hours · 09:00–11:00')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Wed/ }));

    expect(screen.getByRole('tab', { name: /Wed/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: /Mon/ })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      'availability-tab-Wed',
    );
    expect(screen.getByRole('heading', { name: 'Wednesday' })).toBeInTheDocument();
    expect(screen.getByText('4 hours · 06:00–09:00, 14:00–15:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '06:00' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('moves between days with the arrow keys', async () => {
    const user = userEvent.setup();
    render(<AvailabilityScheduler value={value} />);

    screen.getByRole('tab', { name: /Mon/ }).focus();
    await user.keyboard('{ArrowLeft}');

    expect(screen.getByRole('tab', { name: /Sun/ })).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'Sunday' })).toBeInTheDocument();
    expect(screen.getByText('Not available')).toBeInTheDocument();
  });

  it('toggles an hour on the selected day', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<AvailabilityScheduler value={value} onChange={onChange} />);

    await user.click(screen.getByRole('tab', { name: /Tue/ }));
    await user.click(screen.getByRole('button', { name: '13:00' }));

    expect(onChange).toHaveBeenCalledWith({ ...value, Tue: [13] });
  });
});

describe('describeDay', () => {
  it('summarises hours as ranges, wrapping midnight', () => {
    expect(describeDay([])).toBe('Not available');
    expect(describeDay([23])).toBe('1 hour · 23:00–00:00');
    expect(describeDay([1, 3, 5, 7])).toBe('4 hours · 4 blocks');
  });
});
