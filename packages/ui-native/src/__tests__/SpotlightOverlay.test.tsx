import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import {
  SpotlightOverlay,
  computeSpotlightHole,
  computeSpotlightPlacement,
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
