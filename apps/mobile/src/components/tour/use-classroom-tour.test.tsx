import React from 'react';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { CLASSROOM_TOURS } from '@/lib/tour/classroom-tours';
import { ClassroomTourCard } from './classroom-tour-card';
import {
  CLASSROOM_TOUR_REPLAY_PARAM,
  useClassroomTour,
  useClassroomTourReplay,
} from './use-classroom-tour';
import { WELCOME_TOUR_DELAY_MS } from './use-welcome-tour';

const mockStartTour = jest.fn();
const mockGetTourOutcome = jest.fn();
const mockDismissTour = jest.fn();
const mockPush = jest.fn();
let mockTour: { isEnabled: boolean; role: string | null; outcomeRevision: number };
let mockChannels: Array<{ id: string }> | undefined;

jest.mock('./tour-provider', () => ({
  useTour: () => ({
    ...mockTour,
    startTour: mockStartTour,
    getTourOutcome: mockGetTourOutcome,
    dismissTour: mockDismissTour,
  }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({ data: { id: 'acct-1', org_id: 'org-1' } }),
}));
jest.mock('@/hooks/use-profile', () => ({
  useProfile: () => ({ data: { id: 'parent-1', kind: 'guardian' } }),
}));
jest.mock('@/hooks/use-learning-space-channels', () => ({
  useLearningSpaceChannels: () => ({ data: mockChannels }),
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({
    colors: {
      tealBg: '#eef',
      teal: '#254',
      card: '#fff',
      text: '#111',
      textMuted: '#666',
      action: '#254',
      actionForeground: '#fff',
    },
  }),
}));
jest.mock('lucide-react-native', () => ({ GraduationCap: () => null }));

beforeEach(() => {
  mockTour = { isEnabled: true, role: 'guardian', outcomeRevision: 0 };
  mockChannels = [{ id: 'space-1' }, { id: 'space-2' }];
  mockStartTour.mockReset().mockResolvedValue(true);
  mockGetTourOutcome.mockReset().mockResolvedValue(null);
  mockDismissTour.mockReset().mockResolvedValue(undefined);
  mockPush.mockReset();
});

describe('useClassroomTour', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('starts the role’s tour once the classroom has loaded', () => {
    const { rerender } = renderHook(({ ready }) => useClassroomTour({ ready }), {
      initialProps: { ready: false },
    });
    act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
    expect(mockStartTour).not.toHaveBeenCalled();

    rerender({ ready: true });
    act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
    expect(mockStartTour).toHaveBeenCalledWith(CLASSROOM_TOURS.guardian, {
      source: 'auto',
    });

    rerender({ ready: false });
    rerender({ ready: true });
    act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
    expect(mockStartTour).toHaveBeenCalledTimes(1);
  });

  it('replays when opened from Help', () => {
    mockTour.role = 'educator';
    renderHook(() =>
      useClassroomTour({ ready: true, tourParam: CLASSROOM_TOUR_REPLAY_PARAM }),
    );
    act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
    expect(mockStartTour).toHaveBeenCalledWith(CLASSROOM_TOURS.educator, {
      source: 'replay',
    });
  });

  it('does nothing with the flag off', () => {
    mockTour.isEnabled = false;
    renderHook(() => useClassroomTour({ ready: true }));
    act(() => jest.advanceTimersByTime(WELCOME_TOUR_DELAY_MS));
    expect(mockStartTour).not.toHaveBeenCalled();
  });
});

describe('ClassroomTourCard', () => {
  it('invites a parent with a booked class into the classroom', async () => {
    render(<ClassroomTourCard channelId="space-9" />);
    expect(await screen.findByText('Get to know your classroom')).toBeTruthy();
    expect(screen.getByText(/Your child's class is booked/)).toBeTruthy();

    fireEvent.press(screen.getByText('Show me'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/(app)/spaces/[channelId]',
      params: { channelId: 'space-9', tab: 'messages' },
    });
  });

  it('records "Not now" as a dismissal', async () => {
    render(<ClassroomTourCard channelId="space-9" />);
    fireEvent.press(await screen.findByText('Not now'));
    expect(mockDismissTour).toHaveBeenCalledWith(CLASSROOM_TOURS.guardian);
  });

  it('stays hidden once the tour was seen', async () => {
    mockGetTourOutcome.mockResolvedValue('completed');
    render(<ClassroomTourCard channelId="space-9" />);
    await waitFor(() => expect(mockGetTourOutcome).toHaveBeenCalled());
    expect(screen.queryByTestId('classroom-tour-card')).toBeNull();
  });

  it('is hidden without a booked class, for staff, or with the flag off', async () => {
    const { rerender } = render(<ClassroomTourCard channelId={null} />);
    await waitFor(() => expect(mockGetTourOutcome).toHaveBeenCalled());
    expect(screen.queryByTestId('classroom-tour-card')).toBeNull();

    mockTour.role = 'staff';
    rerender(<ClassroomTourCard channelId="space-9" />);
    await act(async () => {});
    expect(screen.queryByTestId('classroom-tour-card')).toBeNull();

    mockTour = { isEnabled: false, role: 'guardian', outcomeRevision: 1 };
    rerender(<ClassroomTourCard channelId="space-9" />);
    await act(async () => {});
    expect(screen.queryByTestId('classroom-tour-card')).toBeNull();
  });
});

describe('useClassroomTourReplay', () => {
  it('opens the first classroom with the replay flag', () => {
    const { result } = renderHook(() => useClassroomTourReplay());
    expect(result.current.available).toBe(true);
    act(() => result.current.replay());
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/(app)/spaces/[channelId]',
      params: { channelId: 'space-1', tab: 'messages', tour: 'replay' },
    });
  });

  it('is unavailable without a classroom or a tour role', () => {
    mockChannels = [];
    expect(renderHook(() => useClassroomTourReplay()).result.current.available).toBe(
      false,
    );
    mockChannels = [{ id: 'space-1' }];
    mockTour.role = null;
    expect(renderHook(() => useClassroomTourReplay()).result.current.available).toBe(
      false,
    );
  });
});
