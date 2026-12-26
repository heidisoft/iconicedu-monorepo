import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { CardFeeNote } from './card-fee-note';

const policy = {
  currency: 'USD',
  rateBasisPoints: 290,
  fixedMinor: 30,
  taxBasisPoints: 1000,
  taxInclusive: false,
  taxLabel: 'GST',
};

describe('CardFeeNote (ADR-035 phase 2b)', () => {
  it('names the fee and the total charged, in the same words as web', () => {
    render(<CardFeeNote policy={policy} amountMinor={3000} />);
    expect(
      screen.getByText(
        'Paying by card adds a $1.29 card processing fee including tax, so the card is charged $31.29.',
      ),
    ).toBeTruthy();
  });

  it('describes the fee when the amount is not known yet', () => {
    render(<CardFeeNote policy={policy} what="Each automatic charge" />);
    expect(
      screen.getByText(
        'Each automatic charge adds a card processing fee: 2.9% + $0.30 per card payment, plus tax.',
      ),
    ).toBeTruthy();
  });

  it('shows nothing when the academy passes no card fee on', () => {
    const view = render(<CardFeeNote policy={null} amountMinor={3000} />);
    expect(view.toJSON()).toBeNull();
  });
});
