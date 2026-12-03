import { TOUR_ANCHORS } from './tour-anchors';
import { TOUR_ROLES } from './tour-types';
import { WELCOME_TOURS } from './welcome-tours';

const knownAnchors = new Set<string>(Object.values(TOUR_ANCHORS));
const wordCount = (text: string) => text.trim().split(/\s+/).length;

describe.each(TOUR_ROLES)('welcome tour for %s', (role) => {
  const tour = WELCOME_TOURS[role];

  it('belongs to its role', () => {
    expect(tour.id).toBe(`welcome.${role}`);
    expect(tour.version).toBeGreaterThanOrEqual(1);
  });

  it('uses unique step ids and known anchors', () => {
    const ids = tour.steps.map((step) => step.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const step of tour.steps) {
      if (step.anchor) expect(knownAnchors.has(step.anchor)).toBe(true);
    }
  });

  it('points at Messages and Notifications, then ends on a centred card', () => {
    const anchors = tour.steps.map((step) => step.anchor);
    expect(anchors).toContain(TOUR_ANCHORS.tabMessages);
    expect(anchors).toContain(TOUR_ANCHORS.tabInbox);
    expect(anchors).toContain(TOUR_ANCHORS.homeProfile);
    expect(tour.steps[tour.steps.length - 1]?.anchor).toBeUndefined();
  });

  it('keeps copy short enough to read at a glance', () => {
    for (const step of tour.steps) {
      expect(step.title.length).toBeLessThanOrEqual(28);
      expect(wordCount(step.body)).toBeLessThanOrEqual(25);
    }
  });
});
