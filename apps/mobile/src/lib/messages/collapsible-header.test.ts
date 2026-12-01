import {
  clampOffset,
  scrollSample,
  settleTarget,
  stepCollapse,
} from '@/lib/messages/collapsible-header';

describe('collapsible header maths', () => {
  it('follows the finger 1:1 in both directions, clamped', () => {
    // 200px of title area, well away from the top.
    expect(stepCollapse(1, 50, 200, 1000)).toBe(0.75);
    expect(stepCollapse(0.75, 300, 200, 1000)).toBe(0);
    expect(stepCollapse(0, -100, 200, 1000)).toBe(0.5);
    expect(stepCollapse(0.5, -500, 200, 1000)).toBe(1);
  });

  it('is always open at the top of the content', () => {
    expect(stepCollapse(0, 10, 200, 0)).toBe(1);
    expect(stepCollapse(0, 10, 200, 150)).toBe(0.25);
    expect(stepCollapse(1, 0, 0, 500)).toBe(1); // not measured yet
  });

  it('maps normal and inverted lists to the same direction', () => {
    expect(scrollSample(120, 2000, 800, false)).toEqual({
      position: 120,
      distanceFromTop: 120,
    });
    // Inverted: offset 0 is the visual bottom, the visual top is maxOffset away.
    expect(scrollSample(120, 2000, 800, true)).toEqual({
      position: -120,
      distanceFromTop: 1080,
    });
    // Bounce past either edge never counts.
    expect(clampOffset(-40, 1200)).toBe(0);
    expect(clampOffset(1300, 1200)).toBe(1200);
  });

  it('settles the way the finger was going, else to the nearer state', () => {
    expect(settleTarget(0.6, 8, 1000, 200)).toBe(0);
    expect(settleTarget(0.4, -8, 1000, 200)).toBe(1);
    expect(settleTarget(0.6, 0, 1000, 200)).toBe(1);
    expect(settleTarget(0.4, 0, 1000, 200)).toBe(0);
  });

  it('settles open near the top so the reserved space never shows as a gap', () => {
    expect(settleTarget(0.2, 8, 60, 200)).toBe(1);
  });
});
