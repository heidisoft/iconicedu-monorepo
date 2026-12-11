import React from 'react';
import { View } from 'react-native';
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

describe('SpotlightOverlay on an edge-to-edge Android screen', () => {
  // Pixel-class device from a production replay: 411x914dp screen, 846dp
  // window (system bars excluded), 45dp status bar.
  const SCREEN = { width: 411, height: 914 };
  const STATUS_BAR = 45;

  afterEach(() => jest.restoreAllMocks());

  function layOutOverlay() {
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
        callback(0, -STATUS_BAR, SCREEN.width, SCREEN.height),
      );
    act(() => {
      fireEvent(screen.getByTestId('spotlight-overlay-surface'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, ...SCREEN } },
      });
    });
  }

  it('draws the hole over the target, not one status bar height above it', () => {
    render(
      <SpotlightOverlay
        visible
        // The Support button as measureInWindow reports it on that device.
        target={{ x: 290, y: 152, width: 100, height: 36 }}
        title="We're here to help"
        body="Tap Support."
        onPrimary={jest.fn()}
      />,
    );
    layOutOverlay();

    const ring = screen.getByTestId('spotlight-overlay-ring');
    expect(ring.props.y).toBe(152 + STATUS_BAR - 8);
    expect(ring.props.x).toBe(290 - 8);
  });

  it('covers the whole screen and frames a tab bar target without clipping it', () => {
    render(
      <SpotlightOverlay
        visible
        // The Account tab: its bottom sits below the 846dp window height.
        target={{ x: 318, y: 800, width: 80, height: 60 }}
        title="Your account"
        body="Manage your profile."
        onPrimary={jest.fn()}
      />,
    );
    layOutOverlay();

    const ring = screen.getByTestId('spotlight-overlay-ring');
    expect(ring.props.y).toBe(800 + STATUS_BAR - 8);
    expect(ring.props.height).toBe(60 + 16);
    expect(screen.getByTestId('spotlight-overlay-placement-above')).toBeTruthy();
  });
});
