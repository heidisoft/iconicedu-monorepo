import { act, renderHook } from '@testing-library/react-native';
import { WELCOME_TOURS } from '@/lib/tour/welcome-tours';
import type { TourOutcome } from '@/lib/tour/tour-types';
import {
  WELCOME_TOUR_DELAY_MS,
  useWelcomeTour,
  useWelcomeTourReplay,
} from './use-welcome-tour';

const mockStartTour = jest.fn();
const mockRequestPushConsent = jest.fn();
let mockTour: { isEnabled: boolean; role: string | null };

jest.mock('./tour-provider', () => ({
  useTour: () => ({ ...mockTour, startTour: mockStartTour }),
}));
jest.mock('@/providers/push-consent-provider', () => ({
  usePushConsent: () => ({ requestPushConsent: mockRequestPushConsent }),
}));

beforeEach(() => {
  jest.useFakeTimers();
  mockTour = { isEnabled: true, role: 'guardian' };
  mockStartTour.mockReset().mockResolvedValue(true);
  mockRequestPushConsent.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  jest.useRealTimers();
});

const lastFinish = () =>
  (mockStartTour.mock.calls.at(-1)?.[1] as { onFinish: (o: TourOutcome) => void })
    .onFinish;

it('starts the role’s tour once Home is ready and settled', () => {
  const { rerender } = renderHook(({ ready }) => useWelcomeTour({ ready }), {
    initialProps: { ready: false },
  });
  act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS * 2));
  expect(mockStartTour).not.toHaveBeenCalled();

  rerender({ ready: true });
  act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS - 1));
  expect(mockStartTour).not.toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(1));
  expect(mockStartTour).toHaveBeenCalledWith(WELCOME_TOURS.guardian, {
    onFinish: expect.any(Function),
  });
});

it('tries only once per role while mounted', () => {
  const { rerender } = renderHook(({ ready }) => useWelcomeTour({ ready }), {
    initialProps: { ready: true },
  });
  act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
  rerender({ ready: false });
  rerender({ ready: true });
  act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
  expect(mockStartTour).toHaveBeenCalledTimes(1);

  mockTour = { isEnabled: true, role: 'child' };
  rerender({ ready: true });
  act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
  expect(mockStartTour).toHaveBeenLastCalledWith(WELCOME_TOURS.child, expect.anything());
});

it('does nothing without the flag or a tour role', () => {
  mockTour = { isEnabled: false, role: 'guardian' };
  const { rerender } = renderHook(() => useWelcomeTour({ ready: true }));
  act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
  mockTour = { isEnabled: true, role: null };
  rerender({});
  act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
  expect(mockStartTour).not.toHaveBeenCalled();
});

it('asks for push consent only after a completed tour', () => {
  renderHook(() => useWelcomeTour({ ready: true }));
  act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));

  lastFinish()('skipped');
  expect(mockRequestPushConsent).not.toHaveBeenCalled();
  lastFinish()('completed');
  expect(mockRequestPushConsent).toHaveBeenCalledTimes(1);
});

it('replays the role’s tour on request', async () => {
  mockTour = { isEnabled: true, role: 'educator' };
  const { result } = renderHook(() => useWelcomeTourReplay());
  expect(result.current.available).toBe(true);
  await act(() => result.current.replay());
  expect(mockStartTour).toHaveBeenCalledWith(WELCOME_TOURS.educator, {
    source: 'replay',
  });
});

it('hides replay when no tour applies', async () => {
  mockTour = { isEnabled: true, role: null };
  const { result } = renderHook(() => useWelcomeTourReplay());
  expect(result.current.available).toBe(false);
  await expect(result.current.replay()).resolves.toBe(false);
  expect(mockStartTour).not.toHaveBeenCalled();
});
