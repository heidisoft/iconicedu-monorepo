import React from 'react';
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';

import { CardFeeNote, cardFeeSentence } from './card-fee-note';

const policy = {
  currency: 'USD',
  rateBasisPoints: 290,
  fixedMinor: 30,
  taxBasisPoints: 1000,
  taxInclusive: false,
  taxLabel: 'GST',
};
const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;

it('names the fee and the total charged for an amount (ADR-035)', () => {
  expect(cardFeeSentence(policy, 3000, 'Paying by card', money)).toBe(
    'Paying by card adds a $1.29 card processing fee including tax, so the card is charged $31.29.',
  );
});

it('describes how the fee is worked out when the amount is not known yet', () => {
  expect(cardFeeSentence(policy, null, 'Each automatic charge', money)).toBe(
    'Each automatic charge adds a card processing fee: 2.9% + $0.30 per card payment, plus tax.',
  );
});

it('shows nothing when the academy passes no card fee on', () => {
  const { container } = render(<CardFeeNote policy={null} amountMinor={3000} />);
  expect(container.textContent).toBe('');
});
