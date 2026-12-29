import React from 'react';
import { render, screen } from '@testing-library/react-native';
import {
  AvailabilitySkeleton,
  AwayTimesSkeleton,
  BillingSkeleton,
  BookingSkeleton,
  CancellationTermsSkeleton,
  ClassListSkeleton,
  EarningsSkeleton,
  FormSkeleton,
  NextOpeningSkeleton,
  RatesSkeleton,
  SessionHistorySkeleton,
  SettingsRowsSkeleton,
  TimesSkeleton,
  WeeklyTimesSkeleton,
} from '.';

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: { border: '#e2e8f0', card: '#ffffff' } }),
}));

describe('page skeletons', () => {
  it.each([
    ['Loading billing', <BillingSkeleton key="s" />],
    ['Loading booking options', <BookingSkeleton key="s" />],
    ['Loading times', <WeeklyTimesSkeleton key="s" />],
    ['Finding the next opening', <NextOpeningSkeleton key="s" />],
    ['Loading earnings', <EarningsSkeleton key="s" />],
    ['Loading availability', <AvailabilitySkeleton key="s" />],
    ['Loading away times', <AwayTimesSkeleton key="s" />],
    ['Loading rates', <RatesSkeleton key="s" />],
    ['Loading cancellation terms', <CancellationTermsSkeleton key="s" />],
    ['Loading extra lessons', <FormSkeleton key="s" label="Loading extra lessons" />],
    ['Loading times', <TimesSkeleton key="s" />],
    ['Loading classes', <ClassListSkeleton key="s" />],
    ['Loading sessions', <SessionHistorySkeleton key="s" />],
    [
      'Loading family',
      <SettingsRowsSkeleton key="s" label="Loading family" groups={[1]} />,
    ],
  ])('announces "%s" once, as a busy region', (label, skeleton) => {
    render(skeleton);

    const region = screen.getByLabelText(label);
    expect(region.props.accessible).toBe(true);
    expect(region.props.accessibilityState).toEqual({ busy: true });
  });

  it('draws as many settings rows as the screen has', () => {
    render(<SettingsRowsSkeleton label="Loading preferences" groups={[2, 3]} />);
    expect(screen.getAllByTestId('settings-skeleton-row')).toHaveLength(5);
  });

  it('draws the session tabs only where the screen hides them', () => {
    const { rerender } = render(<SessionHistorySkeleton />);
    expect(screen.queryByTestId('session-skeleton-tabs')).toBeNull();

    rerender(<SessionHistorySkeleton tabs />);
    expect(screen.getByTestId('session-skeleton-tabs')).toBeTruthy();
  });
});
