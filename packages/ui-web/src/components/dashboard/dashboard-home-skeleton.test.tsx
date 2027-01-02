import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DashboardHomeSkeleton } from './dashboard-home-skeleton';

describe('DashboardHomeSkeleton', () => {
  it('draws the sections every Home shares', () => {
    render(<DashboardHomeSkeleton />);

    expect(screen.getByRole('region', { name: 'Home loading' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    for (const section of ['lead', 'sessions', 'glance', 'shortcuts']) {
      expect(screen.getByTestId(`home-skeleton-${section}`)).toBeInTheDocument();
    }
  });
});
