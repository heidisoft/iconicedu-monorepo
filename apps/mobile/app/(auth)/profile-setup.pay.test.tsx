import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { gradeChoices, type PayAskDraft } from '@iconicedu/shared-types';
import { EducatorProfileStep } from './profile-setup';

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: new Proxy({}, { get: () => '#000000' }) }),
}));

const styles = new Proxy(
  { placeholderColor: '#999' },
  {
    get: (target, key) => (key in target ? target[key as 'placeholderColor'] : {}),
  },
);
const colors = new Proxy({}, { get: () => '#000000' });

const options = {
  ranges: [{ currency: 'LKR', minimumMinor: 100_000, maximumMinor: 300_000 }],
  canAsk: true,
};

function Step({ onPay }: { onPay: (pay: PayAskDraft) => void }) {
  const [pay, setPay] = React.useState<PayAskDraft>({
    currency: 'LKR',
    rate: '',
    lines: [],
  });
  return (
    <EducatorProfileStep
      subjects={['Math', 'Art']}
      setSubjects={jest.fn()}
      gradeLevels={['grade_6']}
      setGradeLevels={jest.fn()}
      pay={pay}
      setPay={(next) => {
        setPay(next);
        onPay(next);
      }}
      payOptions={options}
      payChoices={gradeChoices(['grade_6'])}
      s={styles as never}
      colors={colors as never}
    />
  );
}

describe('EducatorProfileStep pay (ADR-043 §2)', () => {
  it('picks the currency from a list, shows the academy’s range and takes a rate', () => {
    const onPay = jest.fn();
    render(<Step onPay={onPay} />);
    expect(screen.getByText('Your pay')).toBeTruthy();
    expect(
      screen.getByText(/The academy pays LKR\s?1,000\.00 to LKR\s?3,000\.00 an hour\./),
    ).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Hourly rate'), '2000');
    expect(onPay).toHaveBeenLastCalledWith({ currency: 'LKR', rate: '2000', lines: [] });

    fireEvent.press(screen.getByLabelText('Paid in'));
    fireEvent.changeText(screen.getByLabelText('Search currencies'), 'AUD');
    fireEvent.press(screen.getByLabelText(/AUD/));
    expect(onPay).toHaveBeenLastCalledWith({ currency: 'AUD', rate: '2000', lines: [] });
    expect(screen.getByText(/The academy has no range in AUD yet/)).toBeTruthy();
  });

  it('adds and removes a different rate for a subject or grade', () => {
    const onPay = jest.fn();
    render(<Step onPay={onPay} />);
    fireEvent.changeText(screen.getByLabelText('Hourly rate'), '2000');
    fireEvent.press(screen.getByText('Different rate for a subject or grade'));
    fireEvent.press(screen.getByLabelText('Subject for rate 1'));
    fireEvent.press(screen.getByLabelText('Art'));
    fireEvent.changeText(screen.getByLabelText('Hourly rate 1'), '2500');
    expect(onPay.mock.lastCall[0].lines).toEqual([
      expect.objectContaining({ subject: 'Art', grades: 'all', rate: '2500' }),
    ]);
    fireEvent.press(screen.getByLabelText('Remove rate 1'));
    expect(onPay.mock.lastCall[0].lines).toEqual([]);
  });
});
