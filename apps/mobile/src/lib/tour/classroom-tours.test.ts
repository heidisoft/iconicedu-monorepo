import { CLASSROOM_TOURS } from './classroom-tours';
import { TOUR_ANCHORS } from './tour-anchors';
import { TOUR_ROLES, type TourStep } from './tour-types';

const knownAnchors = new Set<string>(Object.values(TOUR_ANCHORS));
const anchorsOf = (step: TourStep): string[] =>
  !step.anchor ? [] : typeof step.anchor === 'string' ? [step.anchor] : [...step.anchor];
const wordCount = (text: string) => text.trim().split(/\s+/).length;

describe.each(TOUR_ROLES)('classroom tour for %s', (role) => {
  const tour = CLASSROOM_TOURS[role];

  it('belongs to its role and opens with a centred welcome', () => {
    expect(tour.id).toBe(`classroom.${role}`);
    expect(tour.steps[0]?.anchor).toBeUndefined();
  });

  it('uses unique step ids and only classroom anchors', () => {
    const ids = tour.steps.map((step) => step.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const step of tour.steps) {
      for (const anchor of anchorsOf(step)) {
        expect(knownAnchors.has(anchor)).toBe(true);
        expect(anchor.startsWith('classroom.')).toBe(true);
      }
    }
  });

  it('explains going live with Join first, then fallbacks that always exist', () => {
    const goingLive = tour.steps.find((step) => step.id === 'going-live');
    expect(goingLive && anchorsOf(goingLive)).toEqual([
      TOUR_ANCHORS.classroomJoin,
      TOUR_ANCHORS.classroomNextClass,
      TOUR_ANCHORS.classroomSessionsTab,
    ]);
  });

  it('keeps copy short enough to read at a glance', () => {
    for (const step of tour.steps) {
      expect(step.title.length).toBeLessThanOrEqual(28);
      expect(wordCount(step.body)).toBeLessThanOrEqual(25);
    }
  });
});

it('only shows the composer step to roles that post in classrooms', () => {
  const hasAttach = (role: (typeof TOUR_ROLES)[number]) =>
    CLASSROOM_TOURS[role].steps.some((step) =>
      anchorsOf(step).includes(TOUR_ANCHORS.classroomAttach),
    );
  expect(hasAttach('guardian')).toBe(true);
  expect(hasAttach('child')).toBe(true);
  expect(hasAttach('educator')).toBe(true);
  expect(hasAttach('staff')).toBe(false);
});
