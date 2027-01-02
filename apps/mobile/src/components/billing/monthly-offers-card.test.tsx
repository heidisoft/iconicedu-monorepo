import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { lightColors } from '@/lib/theme';
import { MonthlyOffersCard } from './monthly-offers-card';

const s = makeBillingStyles(lightColors);

describe('MonthlyOffersCard', () => {
  it('shows each child’s progress toward the monthly saving', () => {
    render(
      <MonthlyOffersCard
        s={s}
        offers={{
          monthly: [
            {
              learnerProfileId: 'ada',
              learnerName: 'Ada',
              label: 'Monthly lessons saving',
              basisPoints: 500,
              minCount: 8,
              expected: 7,
              month: '2027-01-01',
            },
          ],
        }}
      />,
    );
    expect(screen.getByText('Monthly lessons saving')).toBeTruthy();
    expect(
      screen.getByText(
        'Ada has 7 of 8 lessons this month. 1 more lesson this month gets 5% of the month back as credit.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByLabelText('Ada: lessons this month').props.accessibilityValue,
    ).toEqual({
      min: 0,
      max: 8,
      now: 7,
    });
  });

  it('renders nothing without progress', () => {
    const { toJSON } = render(<MonthlyOffersCard s={s} offers={{ monthly: [] }} />);
    expect(toJSON()).toBeNull();
  });
});
