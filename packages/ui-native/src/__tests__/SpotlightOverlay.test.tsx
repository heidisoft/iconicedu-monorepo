import React from 'react';
import { BackHandler, Modal, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import {
  SpotlightOverlay,
  computeSpotlightHole,
  computeSpotlightPlacement,
  toOverlayRect,
} from '../components/SpotlightOverlay';

const WINDOW = { width: 400, height: 800 };

describe('computeSpotlightHole', () => {
  it('pads the target', () => {
    expect(
      computeSpotlightHole({ x: 100, y: 100, width: 50, height: 20 }, 8, WINDOW),
    ).toEqual({
      x: 92,
      y: 92,
      width: 66,
      height: 36,
    });
  });

  it('keeps a target at the screen edge inside the window', () => {
    expect(
      computeSpotlightHole({ x: 0, y: 760, width: 100, height: 40 }, 8, WINDOW),
    ).toEqual({
      x: 0,
      y: 752,
      width: 108,
      height: 48,
    });
  });

  it('returns null for a missing or unmeasured target', () => {
    expect(computeSpotlightHole(null, 8, WINDOW)).toBeNull();
    expect(
      computeSpotlightHole({ x: 10, y: 10, width: 0, height: 0 }, 8, WINDOW),
    ).toBeNull();
  });
});

describe('computeSpotlightPlacement', () => {
  const base = { windowHeight: 800, gap: 12, safeTop: 40, safeBottom: 30 };

  it('centres the card without a hole', () => {
    expect(computeSpotlightPlacement({ ...base, hole: null })).toEqual({
      kind: 'center',
    });
  });

  it('puts the card below a target near the top', () => {
    expect(
      computeSpotlightPlacement({
        ...base,
        hole: { x: 0, y: 60, width: 40, height: 40 },
      }),
    ).toEqual({ kind: 'below', top: 112 });
  });

  it('puts the card above a tab bar target', () => {
    expect(
      computeSpotlightPlacement({
        ...base,
        hole: { x: 0, y: 720, width: 80, height: 60 },
      }),
    ).toEqual({ kind: 'above', bottom: 92 });
  });
});

describe('SpotlightOverlay', () => {
  it('shows the step and wires every action', () => {
    const onPrimary = jest.fn();
    const onBack = jest.fn();
    const onSkip = jest.fn();
    render(
      <SpotlightOverlay
        visible
        target={{ x: 20, y: 700, width: 60, height: 50 }}
        title="Never miss an update"
        body="Reminders land here."
        stepLabel="2 of 5"
        onPrimary={onPrimary}
        onBack={onBack}
        onSkip={onSkip}
      />,
    );

    expect(screen.getByText('2 of 5')).toBeTruthy();
    expect(screen.getByText('Never miss an update')).toBeTruthy();
    expect(screen.getByTestId('spotlight-overlay-ring')).toBeTruthy();

    fireEvent.press(screen.getByText('Next'));
    fireEvent.press(screen.getByText('Back'));
    fireEvent.press(screen.getByText('Skip tour'));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it('centres a card with no target and hides optional buttons', () => {
    render(
      <SpotlightOverlay
        visible
        target={null}
        title="You're all set!"
        body="Enjoy."
        primaryLabel="Done"
        onPrimary={jest.fn()}
      />,
    );

    expect(screen.getByTestId('spotlight-overlay-placement-center')).toBeTruthy();
    expect(screen.queryByTestId('spotlight-overlay-ring')).toBeNull();
    expect(screen.queryByText('Back')).toBeNull();
    expect(screen.queryByText('Skip tour')).toBeNull();
    expect(screen.getByText('Done')).toBeTruthy();
  });
});

describe('toOverlayRect', () => {
  it('moves a target below the status bar into the edge-to-edge overlay', () => {
    // Android: measureInWindow reports y below a 45dp status bar, and the
    // full-screen modal's own root measures at y = -45.
    expect(
      toOverlayRect({ x: 290, y: 152, width: 100, height: 36 }, { x: 0, y: -45 }),
    ).toEqual({ x: 290, y: 197, width: 100, height: 36 });
  });

  it('leaves the target alone when the overlay starts at the window origin (iOS)', () => {
    const target = { x: 20, y: 700, width: 60, height: 50 };
    expect(toOverlayRect(target, { x: 0, y: 0 })).toEqual(target);
    expect(toOverlayRect(null, { x: 0, y: -45 })).toBeNull();
  });
});

describe('SpotlightOverlay positioning on any device', () => {
  // A Pixel-class device from a production replay: a 411x914dp screen with a
  // 45dp status bar. Android's measureInWindow reports y below the status bar,
  // so a full-screen layer measures its own root at y = -statusBar.
  const SCREEN = { width: 411, height: 914 };

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  function layOutOverlay(origin: { x: number; y: number }, size = SCREEN) {
    jest
      .spyOn(
        View.prototype as unknown as {
          measureInWindow: (
            cb: (x: number, y: number, w: number, h: number) => void,
          ) => void;
        },
        'measureInWindow',
      )
      .mockImplementation((callback) =>
        callback(origin.x, origin.y, size.width, size.height),
      );
    act(() => {
      fireEvent(screen.getByTestId('spotlight-overlay'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, ...size } },
      });
    });
  }

  function renderOverlay(target: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) {
    return render(
      <SpotlightOverlay
        visible
        target={target}
        title="We're here to help"
        body="Tap Support."
        onPrimary={jest.fn()}
        onSkip={jest.fn()}
      />,
    );
  }

  it.each([
    ['iOS or a device with no offset', 0],
    ['a 24dp Android status bar', 24],
    ['a 45dp Android status bar (replay device)', 45],
    ['a tall 63dp cutout status bar', 63],
  ])('frames the target exactly on %s', (_label, statusBar) => {
    // The Support button sits 197dp from the top of the screen on every device;
    // measureInWindow reports it relative to the same origin as the overlay.
    renderOverlay({ x: 290, y: 197 - statusBar, width: 100, height: 36 });
    layOutOverlay({ x: 0, y: -statusBar });

    const ring = screen.getByTestId('spotlight-overlay-ring');
    expect(ring.props.x).toBe(290 - 8);
    expect(ring.props.y).toBe(197 - 8);
  });

  it('covers its own layout size and frames a tab bar target without clipping it', () => {
    renderOverlay({ x: 318, y: 845 - 45, width: 80, height: 60 });
    layOutOverlay({ x: 0, y: -45 });

    const ring = screen.getByTestId('spotlight-overlay-ring');
    expect(ring.props.y).toBe(845 - 8);
    expect(ring.props.height).toBe(60 + 16);
    expect(screen.getByTestId('spotlight-overlay-placement-above')).toBeTruthy();
  });

  it('stays invisible until it has measured itself, so nothing flashes out of place', () => {
    renderOverlay({ x: 290, y: 152, width: 100, height: 36 });
    expect(StyleSheetFlatten(screen.getByTestId('spotlight-overlay')).opacity).toBe(0);
  });

  it('still appears if the self-measurement never arrives', () => {
    jest.useFakeTimers();
    renderOverlay({ x: 290, y: 152, width: 100, height: 36 });
    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(screen.getByTestId('spotlight-overlay-ring')).toBeTruthy();
  });

  it('moves to the next step right as the measurement fallback fires', () => {
    // The tour hides and shows the overlay between steps. When that lands
    // between the fallback firing and React rendering it, the first fade starts
    // while the previous step's view is unmounted but not yet detached.
    jest.useFakeTimers();
    jest.spyOn(console, 'error').mockImplementation(() => {}); // act() warning
    const overlay = (visible: boolean) => (
      <SpotlightOverlay
        visible={visible}
        target={null}
        title="We're here to help"
        body="Tap Support."
        onPrimary={jest.fn()}
      />
    );
    const view = render(overlay(true));
    jest.advanceTimersByTime(250); // Outside act(), so the update stays pending.
    view.rerender(overlay(false));
    view.rerender(overlay(true));
    expect(screen.getByText("We're here to help")).toBeTruthy();
  });

  it('skips the tour on the Android back button while visible', () => {
    const listeners: Array<() => boolean> = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      listeners.push(handler as () => boolean);
      return { remove: jest.fn() };
    });
    const onSkip = jest.fn();
    render(
      <SpotlightOverlay
        visible
        target={null}
        title="Welcome"
        body="Hi."
        onPrimary={jest.fn()}
        onSkip={onSkip}
      />,
    );

    expect(listeners).toHaveLength(1);
    expect(listeners[0]!()).toBe(true);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it('draws in the app window, not a Modal (a separate window on Android)', () => {
    // A Modal's coordinates don't match measureInWindow on Android, which put
    // every highlight a status bar's height too high on real devices.
    renderOverlay({ x: 290, y: 152, width: 100, height: 36 });
    expect(screen.UNSAFE_queryByType(Modal)).toBeNull();
  });

  it('renders nothing while not visible', () => {
    render(
      <SpotlightOverlay
        visible={false}
        target={null}
        title="Hidden"
        body="Hidden."
        onPrimary={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('spotlight-overlay')).toBeNull();
    expect(screen.queryByText('Hidden')).toBeNull();
  });
});

function StyleSheetFlatten(node: { props: { style?: unknown } }): { opacity?: unknown } {
  const { StyleSheet } = require('react-native') as typeof import('react-native');
  const flat = StyleSheet.flatten(node.props.style as never) as { opacity?: unknown };
  const opacity = flat?.opacity as { __getValue?: () => number } | number | undefined;
  return {
    opacity:
      typeof opacity === 'object' && opacity?.__getValue ? opacity.__getValue() : opacity,
  };
}
