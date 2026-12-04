import { TOUR_ANCHORS } from './tour-anchors';
import { TOURS, getTour } from './tour-catalog';
import { TOUR_KINDS, TOUR_ROLES, type TourStep } from './tour-types';

const knownAnchors = new Set<string>(Object.values(TOUR_ANCHORS));
const anchorsOf = (step: TourStep): string[] =>
  !step.anchor ? [] : typeof step.anchor === 'string' ? [step.anchor] : [...step.anchor];
const wordCount = (text: string) => text.trim().split(/\s+/).length;

/** Anchor id prefix each tour may use, so a tour never points at another screen. */
const SCREEN_PREFIX = {
  home: 'home.',
  messages: 'messages.',
  notifications: 'inbox.',
  account: 'account.',
  classroom: 'classroom.',
} as const;

describe.each(TOUR_KINDS)('%s tours', (kind) => {
  describe.each(TOUR_ROLES)('for %s', (role) => {
    const tour = getTour(kind, role);

    it('belongs to its screen and role', () => {
      expect(tour.id).toBe(`${kind}.${role}`);
      expect(tour.version).toBeGreaterThanOrEqual(1);
      expect(tour.steps.length).toBeGreaterThan(0);
    });

    it('uses unique step ids and only this screen’s anchors', () => {
      const ids = tour.steps.map((step) => step.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const step of tour.steps) {
        for (const anchor of anchorsOf(step)) {
          expect(knownAnchors.has(anchor)).toBe(true);
          expect(anchor.startsWith(SCREEN_PREFIX[kind])).toBe(true);
        }
      }
    });

    it('keeps copy short enough to read at a glance', () => {
      for (const step of tour.steps) {
        expect(step.title.length).toBeLessThanOrEqual(28);
        expect(wordCount(step.body)).toBeLessThanOrEqual(25);
      }
    });
  });
});

const anchorsIn = (kind: keyof typeof TOURS, role: (typeof TOUR_ROLES)[number]) =>
  getTour(kind, role).steps.flatMap(anchorsOf);

it('Home walks through the overview, each tab, then Support', () => {
  for (const role of TOUR_ROLES) {
    expect(
      anchorsIn('home', role).filter(
        (anchor) => anchor !== TOUR_ANCHORS.homeFamilySwitch,
      ),
    ).toEqual([
      TOUR_ANCHORS.homeOverview,
      TOUR_ANCHORS.homeMessagesTab,
      TOUR_ANCHORS.homeNotificationsTab,
      TOUR_ANCHORS.homeAccountTab,
      TOUR_ANCHORS.homeSupport,
    ]);
  }
});

it('only parents are shown how to switch to a child’s account, just before Support', () => {
  for (const role of TOUR_ROLES) {
    const anchors = anchorsIn('home', role);
    expect(anchors.includes(TOUR_ANCHORS.homeFamilySwitch)).toBe(role === 'guardian');
  }
  expect(anchorsIn('home', 'guardian').slice(-2)).toEqual([
    TOUR_ANCHORS.homeFamilySwitch,
    TOUR_ANCHORS.homeSupport,
  ]);
});

it('Messages shows All and the filters, swiping a conversation, then Mark all read', () => {
  for (const role of TOUR_ROLES) {
    expect(anchorsIn('messages', role)).toEqual([
      TOUR_ANCHORS.messagesAll,
      TOUR_ANCHORS.messagesDirect,
      TOUR_ANCHORS.messagesClassrooms,
      TOUR_ANCHORS.messagesConversationSwipe,
      TOUR_ANCHORS.messagesMarkAllRead,
    ]);
  }
});

it('Notifications shows each tab, then a notification, then Mark all read', () => {
  for (const role of TOUR_ROLES) {
    expect(anchorsIn('notifications', role)).toEqual([
      TOUR_ANCHORS.inboxTabAll,
      TOUR_ANCHORS.inboxTabClasses,
      TOUR_ANCHORS.inboxTabPayment,
      TOUR_ANCHORS.inboxTabSystem,
      TOUR_ANCHORS.inboxFirstItem,
      TOUR_ANCHORS.inboxMarkAllRead,
    ]);
  }
});

it('Account shows the profile, then where to take tours again', () => {
  for (const role of TOUR_ROLES) {
    if (role === 'guardian') continue;
    expect(anchorsIn('account', role)).toEqual([
      TOUR_ANCHORS.accountProfile,
      TOUR_ANCHORS.accountHelp,
    ]);
  }
});

it('Account for parents starts with switching to a child and covers Family', () => {
  expect(anchorsIn('account', 'guardian')).toEqual([
    TOUR_ANCHORS.accountFamilySwitch,
    TOUR_ANCHORS.accountProfile,
    TOUR_ANCHORS.accountFamily,
    TOUR_ANCHORS.accountHelp,
  ]);
});
