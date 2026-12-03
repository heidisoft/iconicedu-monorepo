import { act, renderHook } from '@testing-library/react-native';
import { getTour } from '@/lib/tour/tour-catalog';
import {
  CLASSROOM_TOUR_REPLAY_PARAM,
  SCREEN_TOUR_DELAY_MS,
  useScreenTour,
  useTourReplays,
} from './use-screen-tour';

const mockStartTour = jest.fn();
const mockNavigate = jest.fn();
const mockPush = jest.fn();
let mockTour: { isEnabled: boolean; role: string | null };
let mockChannels: Array<{ id: string }> | undefined;

jest.mock('./tour-provider', () => ({
  useTour: () => ({ ...mockTour, startTour: mockStartTour }),
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ navigate: mockNavigate, push: mockPush }),
}));
jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({ data: { id: 'acct-1', org_id: 'org-1' } }),
}));
jest.mock('@/hooks/use-profile', () => ({
  useProfile: () => ({ data: { id: 'parent-1', kind: 'guardian' } }),
}));
jest.mock('@/hooks/use-learning-space-channels', () => ({
  useLearningSpaceChannels: () => ({ data: mockChannels }),
}));

beforeEach(() => {
  mockTour = { isEnabled: true, role: 'guardian' };
  mockChannels = [{ id: 'space-1' }, { id: 'space-2' }];
  mockStartTour.mockReset().mockResolvedValue(true);
  mockNavigate.mockReset();
  mockPush.mockReset();
});

describe('useScreenTour', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('starts the screen’s tour for the role once the screen is ready and settled', () => {
    const { rerender } = renderHook(({ ready }) => useScreenTour('messages', { ready }), {
      initialProps: { ready: false },
    });
    act(() => jest.advanceTimersByTime(SCREEN_TOUR_DELAY_MS * 2));
    expect(mockStartTour).not.toHaveBeenCalled();

    rerender({ ready: true });
    act(() => jest.advanceTimersByTime(SCREEN_TOUR_DELAY_MS - 1));
    expect(mockStartTour).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1));
    expect(mockStartTour).toHaveBeenCalledWith(getTour('messages', 'guardian'), {
      source: 'auto',
      onFinish: expect.any(Function),
    });
  });

  it('tries once per role while mounted', () => {
    const { rerender } = renderHook(({ ready }) => useScreenTour('home', { ready }), {
      initialProps: { ready: true },
    });
    act(() => jest.advanceTimersByTime(SCREEN_TOUR_DELAY_MS));
    rerender({ ready: false });
    rerender({ ready: true });
    act(() => jest.advanceTimersByTime(SCREEN_TOUR_DELAY_MS));
    expect(mockStartTour).toHaveBeenCalledTimes(1);

    mockTour = { isEnabled: true, role: 'child' };
    rerender({ ready: true });
    act(() => jest.advanceTimersByTime(SCREEN_TOUR_DELAY_MS));
    expect(mockStartTour).toHaveBeenLastCalledWith(
      getTour('home', 'child'),
      expect.anything(),
    );
  });

  it('replays when asked and passes the outcome on', () => {
    const onFinish = jest.fn();
    renderHook(() => useScreenTour('classroom', { ready: true, replay: true, onFinish }));
    act(() => jest.advanceTimersByTime(SCREEN_TOUR_DELAY_MS));
    const [, options] = mockStartTour.mock.calls[0];
    expect(options.source).toBe('replay');
    options.onFinish('completed');
    expect(onFinish).toHaveBeenCalledWith('completed');
  });

  it('does nothing without the flag or a tour role', () => {
    mockTour = { isEnabled: false, role: 'guardian' };
    const { rerender } = renderHook(() => useScreenTour('home', { ready: true }));
    act(() => jest.advanceTimersByTime(SCREEN_TOUR_DELAY_MS));
    mockTour = { isEnabled: true, role: null };
    rerender({});
    act(() => jest.advanceTimersByTime(SCREEN_TOUR_DELAY_MS));
    expect(mockStartTour).not.toHaveBeenCalled();
  });
});

describe('useTourReplays', () => {
  const run = (label: string) => {
    const { result } = renderHook(() => useTourReplays());
    const option = result.current.find((item) => item.label === label);
    expect(option).toBeDefined();
    act(() => option!.run());
  };

  it('lists every tour, with Classrooms when the person has one', () => {
    const { result } = renderHook(() => useTourReplays());
    expect(result.current.map((option) => option.label)).toEqual([
      'Your home screen',
      'Messages',
      'Notifications',
      'Your account',
      'Classrooms',
    ]);
  });

  it('opens each tab and replays its tour there', () => {
    run('Your home screen');
    expect(mockNavigate).toHaveBeenLastCalledWith('/(app)/(tabs)');
    run('Messages');
    expect(mockNavigate).toHaveBeenLastCalledWith('/(app)/(tabs)/messages');
    run('Notifications');
    expect(mockNavigate).toHaveBeenLastCalledWith('/(app)/(tabs)/inbox');
    expect(mockStartTour.mock.calls.map(([tour, options]) => [tour.id, options])).toEqual(
      [
        ['home.guardian', { source: 'replay' }],
        ['messages.guardian', { source: 'replay' }],
        ['notifications.guardian', { source: 'replay' }],
      ],
    );
  });

  it('replays the Account tour in place', () => {
    run('Your account');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockStartTour).toHaveBeenCalledWith(getTour('account', 'guardian'), {
      source: 'replay',
    });
  });

  it('opens the first classroom to replay the classroom tour', () => {
    run('Classrooms');
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/(app)/spaces/[channelId]',
      params: {
        channelId: 'space-1',
        tab: 'messages',
        tour: CLASSROOM_TOUR_REPLAY_PARAM,
      },
    });
  });

  it('leaves out Classrooms without a classroom, and everything without a tour', () => {
    mockChannels = [];
    expect(
      renderHook(() => useTourReplays()).result.current.map((o) => o.kind),
    ).not.toContain('classroom');
    mockTour = { isEnabled: true, role: null };
    expect(renderHook(() => useTourReplays()).result.current).toEqual([]);
  });

  it('describes each guide in the person’s own terms', () => {
    const describe = () =>
      Object.fromEntries(
        renderHook(() => useTourReplays()).result.current.map((o) => [
          o.kind,
          o.description,
        ]),
      );
    expect(describe().messages).toBe("Chatting with your child's tutor and classes");
    expect(describe().home).toMatch(/your child's account/);
    mockTour = { isEnabled: true, role: 'educator' };
    expect(describe().messages).toBe('Messaging parents and your classes');
    expect(describe().home).not.toMatch(/child/);
  });
});
