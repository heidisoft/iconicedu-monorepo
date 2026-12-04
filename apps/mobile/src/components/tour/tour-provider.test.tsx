import React, { useEffect } from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AnalyticsEvent } from '@iconicedu/utils';
import {
  TourProvider,
  isRectOnScreen,
  useTour,
  type TourContextValue,
} from './tour-provider';
import type { TourDefinition } from '@/lib/tour/tour-types';

const mockCapture = jest.fn();
const mockGet = jest.fn();
const mockSet = jest.fn();
let mockFlag = true;
let mockFamily: {
  account: Record<string, unknown> | null;
  profile: Record<string, unknown> | null;
  isViewingAsChild: boolean;
};

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: (...args: unknown[]) => mockGet(...args),
  setItem: (...args: unknown[]) => mockSet(...args),
}));
jest.mock('@/hooks/use-mobile-feature-flag', () => ({
  useMobileFeatureFlag: () => mockFlag,
}));
jest.mock('@/providers/family-view-provider', () => ({
  useFamilyView: () => mockFamily,
}));
jest.mock('@/providers/analytics-provider', () => ({
  useAnalytics: () => ({ capture: mockCapture }),
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({
    colors: {
      card: '#fff',
      text: '#111',
      textMuted: '#666',
      action: '#254',
      actionForeground: '#fff',
      border: '#ddd',
    },
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/components/sheets/native-sheet', () => ({
  NativeSheet: ({
    visible,
    children,
  }: {
    visible: boolean;
    children: React.ReactNode;
  }) => (visible ? children : null),
}));

const welcome: TourDefinition = {
  id: 'home.guardian',
  version: 1,
  steps: [
    {
      id: 'home',
      anchor: 'home.overview',
      title: 'Your week at a glance',
      body: 'Classes.',
    },
    {
      id: 'support',
      anchor: 'home.support',
      title: "We're here to help",
      body: 'Support.',
    },
    { id: 'inbox', anchor: 'tabs.inbox', title: 'Never miss an update', body: 'Alerts.' },
    { id: 'done', title: "You're all set!", body: 'Enjoy.' },
  ],
};

function measurable(rect = { x: 10, y: 100, width: 80, height: 40 }) {
  return {
    current: {
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) =>
        cb(rect.x, rect.y, rect.width, rect.height),
    },
  };
}

type Rect = { x: number; y: number; width: number; height: number };

let tour: TourContextValue;
function Harness({
  anchors,
  rects = {},
}: {
  anchors: string[];
  rects?: Record<string, Rect>;
}) {
  tour = useTour();
  const { registerAnchor } = tour;
  useEffect(() => {
    const cleanups = anchors.map((id) => registerAnchor(id, measurable(rects[id])));
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [anchors, rects, registerAnchor]);
  return <Text>{tour.activeTourId ?? 'idle'}</Text>;
}

function renderTour(
  anchors = ['home.overview', 'home.support', 'tabs.inbox'],
  rects?: Record<string, Rect>,
) {
  return render(
    <TourProvider anchorTimeoutMs={60} pollIntervalMs={10}>
      <Harness anchors={anchors} rects={rects} />
    </TourProvider>,
  );
}

async function start(options?: Parameters<TourContextValue['startTour']>[1]) {
  let started = false;
  await act(async () => {
    started = await tour.startTour(welcome, options);
  });
  return started;
}

const eventsNamed = (name: string) =>
  mockCapture.mock.calls.filter(([event]) => event === name).map(([, props]) => props);

beforeEach(() => {
  mockFlag = true;
  mockFamily = {
    account: { org_id: 'org-1' },
    profile: { id: 'parent-1', kind: 'guardian' },
    isViewingAsChild: false,
  };
  mockCapture.mockReset();
  mockGet.mockReset().mockResolvedValue(null);
  mockSet.mockReset().mockResolvedValue(undefined);
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

it('walks every step, then saves the tour as completed', async () => {
  renderTour();
  expect(await start()).toBe(true);

  expect(await screen.findByText('Your week at a glance')).toBeTruthy();
  expect(screen.getByText('1 of 4')).toBeTruthy();
  expect(screen.queryByText('Back')).toBeNull();

  fireEvent.press(screen.getByText('Next'));
  expect(await screen.findByText("We're here to help")).toBeTruthy();
  expect(screen.getByText('2 of 4')).toBeTruthy();

  fireEvent.press(screen.getByText('Back'));
  expect(await screen.findByText('Your week at a glance')).toBeTruthy();

  fireEvent.press(screen.getByText('Next'));
  await screen.findByText("We're here to help");
  fireEvent.press(screen.getByText('Next'));
  await screen.findByText('Never miss an update');
  fireEvent.press(screen.getByText('Next'));
  expect(await screen.findByText("You're all set!")).toBeTruthy();
  expect(screen.queryByText('Skip tour')).toBeNull();

  fireEvent.press(screen.getByText('Done'));
  await waitFor(() => expect(screen.getByText('idle')).toBeTruthy());

  expect(mockSet).toHaveBeenCalledWith(
    'tour:home.guardian:v1:org-1:parent-1',
    'completed',
  );
  expect(eventsNamed(AnalyticsEvent.TOUR_STARTED)).toHaveLength(1);
  expect(eventsNamed(AnalyticsEvent.TOUR_COMPLETED)[0]).toMatchObject({
    tour_id: 'home.guardian',
    step_id: 'done',
    source: 'auto',
    mode: 'spotlight',
  });
});

it('skips a step whose anchor never appears', async () => {
  renderTour(['home.overview', 'tabs.inbox']);
  await start();
  await screen.findByText('Your week at a glance');

  fireEvent.press(screen.getByText('Next'));
  expect(await screen.findByText('Never miss an update')).toBeTruthy();
  expect(screen.getByText('2 of 3')).toBeTruthy();
  expect(eventsNamed(AnalyticsEvent.TOUR_STEP_VIEWED).map((p) => p.step_id)).toEqual([
    'home',
    'inbox',
  ]);
});

it('records a skip with the step it happened on', async () => {
  renderTour();
  await start();
  await screen.findByText('Your week at a glance');

  fireEvent.press(screen.getByText('Skip tour'));
  await waitFor(() => expect(screen.getByText('idle')).toBeTruthy());
  expect(mockSet).toHaveBeenCalledWith('tour:home.guardian:v1:org-1:parent-1', 'skipped');
  expect(eventsNamed(AnalyticsEvent.TOUR_SKIPPED)[0]).toMatchObject({ step_id: 'home' });
});

it('does not repeat a tour that was already seen, but replays on request', async () => {
  mockGet.mockResolvedValue('completed');
  renderTour();
  expect(await start()).toBe(false);
  expect(await start({ source: 'replay' })).toBe(true);
  expect(eventsNamed(AnalyticsEvent.TOUR_STARTED)[0]).toMatchObject({ source: 'replay' });
});

it('stays off while the feature flag is off', async () => {
  mockFlag = false;
  renderTour();
  expect(await start()).toBe(false);
  expect(screen.getByText('idle')).toBeTruthy();
});

it('refuses another role’s tour and any tour while viewing as a child', async () => {
  mockFamily.profile = { id: 'tutor-1', kind: 'educator' };
  const view = renderTour();
  expect(await start()).toBe(false);

  mockFamily = {
    ...mockFamily,
    profile: { id: 'kid-1', kind: 'child' },
    isViewingAsChild: true,
  };
  view.rerender(
    <TourProvider anchorTimeoutMs={60} pollIntervalMs={10}>
      <Harness anchors={[]} />
    </TourProvider>,
  );
  expect(tour.role).toBeNull();
  expect(await start()).toBe(false);
});

it('shows a readable list instead of a spotlight for screen reader users', async () => {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
  renderTour();
  await start();

  expect(await screen.findByText('Got it')).toBeTruthy();
  expect(screen.getByText('Your week at a glance')).toBeTruthy();
  expect(screen.getByText('Never miss an update')).toBeTruthy();
  expect(screen.queryByText('Next')).toBeNull();

  fireEvent.press(screen.getByText('Got it'));
  await waitFor(() => expect(screen.getByText('idle')).toBeTruthy());
  expect(eventsNamed(AnalyticsEvent.TOUR_COMPLETED)[0]).toMatchObject({ mode: 'list' });
});

it('is a no-op outside the provider', async () => {
  render(<Harness anchors={['home.support']} />);
  expect(tour.isEnabled).toBe(false);
  await expect(tour.startTour(welcome)).resolves.toBe(false);
});

it('skips a step whose anchor is scrolled off screen', async () => {
  renderTour(undefined, { 'home.support': { x: 900, y: 100, width: 120, height: 40 } });
  await start();
  await screen.findByText('Your week at a glance');

  fireEvent.press(screen.getByText('Next'));
  expect(await screen.findByText('Never miss an update')).toBeTruthy();
  expect(eventsNamed(AnalyticsEvent.TOUR_STEP_VIEWED).map((p) => p.step_id)).toEqual([
    'home',
    'inbox',
  ]);
});

it('reports the outcome to the caller when the tour ends', async () => {
  const onFinish = jest.fn();
  renderTour();
  await start({ onFinish });
  await screen.findByText('Your week at a glance');
  fireEvent.press(screen.getByText('Skip tour'));
  await waitFor(() => expect(onFinish).toHaveBeenCalledWith('skipped'));
});

describe('isRectOnScreen', () => {
  const window = { width: 400, height: 800 };
  it('accepts a target whose centre is visible', () => {
    expect(isRectOnScreen({ x: 350, y: 760, width: 80, height: 60 }, window)).toBe(true);
  });
  it('rejects targets scrolled away or not laid out', () => {
    expect(isRectOnScreen({ x: 420, y: 100, width: 80, height: 40 }, window)).toBe(false);
    expect(isRectOnScreen({ x: 10, y: -90, width: 80, height: 40 }, window)).toBe(false);
    expect(isRectOnScreen({ x: 10, y: 10, width: 0, height: 0 }, window)).toBe(false);
  });
});

describe('anchor resolution', () => {
  const liveTour: TourDefinition = {
    id: 'classroom.guardian',
    version: 1,
    steps: [
      {
        id: 'going-live',
        anchor: ['classroom.join', 'classroom.next-class'],
        title: 'Joining class',
        body: 'Join here.',
      },
      { id: 'done', title: 'Done card', body: 'Bye.' },
    ],
  };

  function Registrar({ id, rect }: { id: string; rect: Rect }) {
    const { registerAnchor } = useTour();
    useEffect(() => registerAnchor(id, measurable(rect)), [id, rect, registerAnchor]);
    return null;
  }

  async function startLive() {
    await act(async () => {
      await tour.startTour(liveTour);
    });
  }

  const ringX = () => screen.getByTestId('tour-spotlight-ring').props.x;

  it('uses the first listed anchor that is on screen', async () => {
    render(
      <TourProvider anchorTimeoutMs={60} pollIntervalMs={10}>
        <Harness anchors={[]} />
        <Registrar id="classroom.join" rect={{ x: 900, y: 40, width: 60, height: 30 }} />
        <Registrar
          id="classroom.next-class"
          rect={{ x: 100, y: 200, width: 120, height: 30 }}
        />
      </TourProvider>,
    );
    await startLive();
    await screen.findByText('Joining class');
    expect(ringX()).toBe(92);
  });

  it('prefers the newest registration of an id, then falls back when it unmounts', async () => {
    const older = { x: 20, y: 200, width: 60, height: 30 };
    const newer = { x: 200, y: 200, width: 60, height: 30 };
    const view = render(
      <TourProvider anchorTimeoutMs={60} pollIntervalMs={10}>
        <Harness anchors={[]} />
        <Registrar id="classroom.join" rect={older} />
        <Registrar id="classroom.join" rect={newer} />
      </TourProvider>,
    );
    await startLive();
    await screen.findByText('Joining class');
    expect(ringX()).toBe(192);

    fireEvent.press(screen.getByText('Skip tour'));
    view.rerender(
      <TourProvider anchorTimeoutMs={60} pollIntervalMs={10}>
        <Harness anchors={[]} />
        <Registrar id="classroom.join" rect={older} />
      </TourProvider>,
    );
    await startLive();
    expect(await screen.findByText('Joining class')).toBeTruthy();
  });
});

it('waits for the reveal scroll to land before measuring the target', async () => {
  // Like ScrollView.scrollTo, the reveal only moves the target on a later frame.
  let scrolled = false;
  const measuredAfterScroll: boolean[] = [];
  const reveal = () => {
    setTimeout(() => {
      scrolled = true;
    }, 0);
  };
  const ref = {
    current: {
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => {
        measuredAfterScroll.push(scrolled);
        cb(10, scrolled ? 100 : 300, 80, 40);
      },
    },
  };
  function RevealingAnchor() {
    const { registerAnchor } = useTour();
    useEffect(() => registerAnchor('home.support', ref, reveal), [registerAnchor]);
    return null;
  }
  render(
    <TourProvider anchorTimeoutMs={200} pollIntervalMs={10}>
      <Harness anchors={['home.overview', 'tabs.inbox']} />
      <RevealingAnchor />
    </TourProvider>,
  );
  await start();
  await screen.findByText('Your week at a glance');

  fireEvent.press(screen.getByText('Next'));
  await screen.findByText("We're here to help");
  expect(measuredAfterScroll.length).toBeGreaterThan(0);
  expect(measuredAfterScroll.every(Boolean)).toBe(true);
});

it("scrolls a step's target into view once before spotlighting it", async () => {
  const reveal = jest.fn();
  function RevealingAnchor() {
    const { registerAnchor } = useTour();
    useEffect(
      () => registerAnchor('home.support', measurable(), reveal),
      [registerAnchor],
    );
    return null;
  }
  render(
    <TourProvider anchorTimeoutMs={60} pollIntervalMs={10}>
      <Harness anchors={['home.overview', 'tabs.inbox']} />
      <RevealingAnchor />
    </TourProvider>,
  );
  await start();
  await screen.findByText('Your week at a glance');
  expect(reveal).not.toHaveBeenCalled();

  fireEvent.press(screen.getByText('Next'));
  await screen.findByText("We're here to help");
  expect(reveal).toHaveBeenCalledTimes(1);
});
