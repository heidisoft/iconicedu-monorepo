import { Alert } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { ApiError } from '@/lib/api/http-client';
import {
  explainJoinPaymentNeeded,
  joinPaymentNeededMessage,
  paymentNeededCoverage,
} from './join-payment-needed';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (path: string) => mockPush(path) } }));
const mockOpenLiveSession = jest.fn();
jest.mock('@/lib/messages/open-live-session', () => ({
  ...jest.requireActual('@/lib/messages/open-live-session'),
  openLiveSession: (href: string) => mockOpenLiveSession(href),
}));
jest.mock('@/components/sheets/native-sheet', () => ({ NativeSheet: () => null }));
jest.mock('@/components/sheets/option-sheet', () => ({ SheetHeader: () => null }));
jest.mock('@iconicedu/ui-native/components/MeetingPasscode', () => ({
  MeetingPasscode: () => null,
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: new Proxy({}, { get: () => '#000000' }) }),
}));
jest.mock('@/hooks/use-meeting-dialog-launch', () => ({
  useMeetingDialogLaunch: () => ({ launch: jest.fn() }),
}));

const coverage = {
  status: 'payment_needed' as const,
  familyId: 'family-1',
  currency: 'USD',
  amountMinor: 9000,
  allowanceEndsOn: '2026-12-01',
  lessonStartAt: '2026-12-08T17:00:00Z',
  overridden: false,
};
const refusal = new ApiError('Payment needed', 402, { code: 'payment_needed', coverage });

beforeEach(() => jest.clearAllMocks());

it('reads the coverage only from a payment-needed refusal', () => {
  expect(paymentNeededCoverage(refusal)).toEqual(coverage);
  expect(paymentNeededCoverage(new ApiError('Nope', 402, { code: 'other' }))).toBeNull();
  expect(paymentNeededCoverage(new ApiError('Forbidden', 403))).toBeNull();
  expect(paymentNeededCoverage(new Error('network'))).toBeNull();
});

it('says what is due and sends the family to Billing', () => {
  expect(joinPaymentNeededMessage(coverage)).toContain('$90.00 is due');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  explainJoinPaymentNeeded(coverage);
  const buttons = alert.mock.calls[0]![2]!;
  buttons.find((button) => button.text === 'Open billing')!.onPress!();
  expect(mockPush).toHaveBeenCalledWith('/(app)/billing');
});

it('never falls back to the classroom link when the join needs payment first', async () => {
  const { useLiveSessionJoin } = jest.requireActual<
    typeof import('@/components/messages/live-session-join-dialog')
  >('@/components/messages/live-session-join-dialog');
  const { result } = renderHook(() =>
    useLiveSessionJoin({
      liveJoinUrl: 'https://meet.example.invalid/static',
      onResolveJoinHref: () => Promise.reject(refusal),
    }),
  );
  await act(async () => {
    await result.current.handleJoinPress();
  });
  expect(mockOpenLiveSession).not.toHaveBeenCalled();

  const other = renderHook(() =>
    useLiveSessionJoin({
      liveJoinUrl: '/s/channel-1',
      onResolveJoinHref: () => Promise.reject(new Error('network')),
    }),
  );
  await act(async () => {
    await other.result.current.handleJoinPress();
  });
  expect(mockOpenLiveSession).toHaveBeenCalledWith('/s/channel-1');
});
