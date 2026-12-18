import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { EducatorProfileStep } from './profile-setup';

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

const styles = new Proxy(
  { placeholderColor: '#999' },
  {
    get: (target, key) => (key in target ? target[key as 'placeholderColor'] : {}),
  },
);
const colors = new Proxy({}, { get: () => '#000000' });

describe('EducatorProfileStep pay (ADR-026 step 2c)', () => {
  it('asks for the currency the tutor is paid in and their expected hourly rate', () => {
    const setPayCurrency = jest.fn();
    const setPayRate = jest.fn();
    render(
      <EducatorProfileStep
        subjects={[]}
        setSubjects={jest.fn()}
        gradeLevels={[]}
        setGradeLevels={jest.fn()}
        payCurrency="LKR"
        setPayCurrency={setPayCurrency}
        payRate=""
        setPayRate={setPayRate}
        s={styles as never}
        colors={colors as never}
      />,
    );
    expect(screen.getByText('Your pay')).toBeTruthy();
    expect(screen.getByLabelText('Paid in').props.value).toBe('LKR');
    expect(screen.getByLabelText('Expected hourly rate').props.placeholder).toBe(
      'e.g. 2000 LKR',
    );
    fireEvent.changeText(screen.getByLabelText('Paid in'), 'usd');
    expect(setPayCurrency).toHaveBeenCalledWith('USD');
    fireEvent.changeText(screen.getByLabelText('Expected hourly rate'), '2000');
    expect(setPayRate).toHaveBeenCalledWith('2000');
  });
});
