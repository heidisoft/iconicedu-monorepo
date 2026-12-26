import React from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { MonthlyOffersCard } from './family-offers-card';

const row = {
  learnerProfileId: 'ada',
  learnerName: 'Ada',
  label: 'Monthly lessons saving',
  basisPoints: 500,
  minCount: 8,
  expected: 7,
  month: '2027-01-01',
};

it('shows how many more lessons each child needs, and who is on track', () => {
  render(
    <MonthlyOffersCard
      offers={{
        monthly: [
          row,
          { ...row, learnerProfileId: 'ben', learnerName: 'Ben', expected: 9 },
        ],
      }}
    />,
  );
  expect(screen.getByText('Monthly lessons saving')).toBeInTheDocument();
  expect(
    screen.getByText(
      'Ada has 7 of 8 lessons this month. 1 more lesson this month gets 5% of the month back as credit.',
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Ben is on track for 9 lessons this month/),
  ).toBeInTheDocument();
  const bars = screen.getAllByRole('progressbar');
  expect(bars[0]).toHaveAttribute('aria-valuenow', '7');
  expect(bars[1]).toHaveAttribute('aria-valuenow', '8');
});

it('shows nothing without monthly progress', () => {
  const { container } = render(<MonthlyOffersCard offers={{ monthly: [] }} />);
  expect(container).toBeEmptyDOMElement();
});
