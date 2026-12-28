import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { FAMILY_CURRENCY_COPY } from '@iconicedu/shared-types';
import { FamilyCurrencyField } from './family-currency-field';

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: new Proxy({}, { get: () => '#000000' }) }),
}));

const choices = { academyCurrency: 'USD', offered: ['USD', 'AUD'], regional: ['LKR'] };
const s = { label: {}, inputHint: {} };

it('lists every currency and says what happens with one the academy can’t take', () => {
  const onChange = jest.fn();
  const { rerender } = render(
    <FamilyCurrencyField choices={choices} currency="USD" onChange={onChange} s={s} />,
  );
  expect(screen.queryByText(/The academy doesn’t take/)).toBeNull();
  fireEvent.press(screen.getByLabelText(FAMILY_CURRENCY_COPY.question));
  fireEvent.changeText(screen.getByLabelText('Search currencies'), 'NZD');
  fireEvent.press(screen.getByLabelText(/NZD/));
  expect(onChange).toHaveBeenCalledWith('NZD');

  rerender(
    <FamilyCurrencyField choices={choices} currency="NZD" onChange={onChange} s={s} />,
  );
  expect(screen.getByText(/doesn’t take payments in NZD yet/)).toBeTruthy();
  rerender(
    <FamilyCurrencyField choices={choices} currency="LKR" onChange={onChange} s={s} />,
  );
  expect(screen.getByText(/needs a card issued where LKR is used/)).toBeTruthy();
});
