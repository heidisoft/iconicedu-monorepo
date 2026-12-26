import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  AUTOPAY_CONSENT_TEXT,
  type FamilyBillingAccountVM,
  type SavedCardVM,
} from '@iconicedu/shared-types';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { lightColors } from '@/lib/theme';
import { AutopayCard } from './autopay-card';

const s = makeBillingStyles(lightColors);
const CARD: SavedCardVM = {
  id: 'card-1',
  brand: 'visa',
  last4: '4242',
  expMonth: 4,
  expYear: 2030,
  autopay: false,
  autopayPaused: false,
};

function renderCard(savedCard: SavedCardVM | null) {
  const account: FamilyBillingAccountVM = {
    currency: 'USD',
    availableCreditMinor: 0,
    promoCreditMinor: 0,
    reservedCreditMinor: 0,
    totalDueMinor: 13_000,
    openItems: [
      {
        kind: 'document',
        id: 'doc-1',
        outstandingMinor: 13_000,
        dueDate: '2999-01-01',
        description: 'January bill',
      },
    ],
    documents: [],
    payments: [],
    savedCard,
  };
  const handlers = { onSetAutopay: jest.fn(), onSaveCardOnWeb: jest.fn() };
  render(<AutopayCard account={account} busy={false} s={s} {...handlers} />);
  return handlers;
}

describe('AutopayCard', () => {
  it('says each automatic charge adds the card fee (ADR-035)', () => {
    render(
      <AutopayCard
        account={{
          currency: 'USD',
          availableCreditMinor: 0,
          promoCreditMinor: 0,
          reservedCreditMinor: 0,
          totalDueMinor: 0,
          openItems: [],
          documents: [],
          payments: [],
          savedCard: CARD,
        }}
        busy={false}
        s={s}
        cardFee={{
          currency: 'USD',
          rateBasisPoints: 290,
          fixedMinor: 30,
          taxBasisPoints: 0,
          taxInclusive: false,
        }}
        onSetAutopay={jest.fn()}
        onSaveCardOnWeb={jest.fn()}
      />,
    );
    expect(
      screen.getByText(
        'Each automatic charge adds a card processing fee: 2.9% + $0.30 per card payment.',
      ),
    ).toBeTruthy();
  });

  it('turns on only after consent', () => {
    const { onSetAutopay } = renderCard(CARD);
    fireEvent.press(screen.getByText('Turn on autopay'));
    expect(onSetAutopay).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText(AUTOPAY_CONSENT_TEXT));
    fireEvent.press(screen.getByText('Turn on autopay'));
    expect(onSetAutopay).toHaveBeenCalledWith(true);
  });

  it('says what it charges next and turns off', () => {
    const { onSetAutopay } = renderCard({ ...CARD, autopay: true });
    expect(screen.getByText('Charges $130.00 on 2999-01-01.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Turn off autopay'));
    expect(onSetAutopay).toHaveBeenCalledWith(false);
  });

  it('asks for consent again after failed charges', () => {
    const { onSetAutopay } = renderCard({ ...CARD, autopay: true, autopayPaused: true });
    expect(screen.getByText('Paused')).toBeTruthy();
    fireEvent.press(screen.getByLabelText(AUTOPAY_CONSENT_TEXT));
    fireEvent.press(screen.getByText('Turn autopay back on'));
    expect(onSetAutopay).toHaveBeenCalledWith(true);
  });

  it('sends families without a card to the web', () => {
    const { onSaveCardOnWeb } = renderCard(null);
    fireEvent.press(screen.getByText('Save a card on the web for autopay'));
    expect(onSaveCardOnWeb).toHaveBeenCalled();
  });
});
