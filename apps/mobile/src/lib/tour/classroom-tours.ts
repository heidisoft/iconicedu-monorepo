import { TOUR_ANCHORS } from './tour-anchors';
import type { TourDefinition, TourRole, TourStep } from './tour-types';

/*
 * Classroom tours, one per role, shown the first time someone opens any
 * classroom: who sees a message, attachments, message actions, Sessions,
 * joining live, and the "more" menu. The Join button
 * only exists close to class time, so the "going live" step falls back to the
 * next-class chip, then the Sessions tab. Completion checks are sent to every
 * participant after class, which the closing cards describe.
 */

const GOING_LIVE_ANCHORS = [
  TOUR_ANCHORS.classroomJoin,
  TOUR_ANCHORS.classroomNextClass,
  TOUR_ANCHORS.classroomSessionsTab,
] as const;

type Copy = [title: string, body: string];

/** Builds a classroom tour in the shared order; omit a step a role doesn't need. */
function classroomTour(
  role: TourRole,
  copy: {
    welcome: Copy;
    audience?: Copy;
    attach?: Copy;
    message?: Copy;
    sessions: Copy;
    goingLive: Copy;
    more: Copy;
    /** Centred closing card; its id differs by role. */
    closing: { id: string; title: string; body: string };
  },
): TourDefinition {
  const step = (
    id: string,
    anchor: TourStep['anchor'],
    [title, body]: Copy,
  ): TourStep => ({
    id,
    anchor,
    title,
    body,
  });
  const steps: TourStep[] = [
    step('welcome', undefined, copy.welcome),
    ...(copy.audience
      ? [step('audience', TOUR_ANCHORS.classroomAudience, copy.audience)]
      : []),
    ...(copy.attach ? [step('attach', TOUR_ANCHORS.classroomAttach, copy.attach)] : []),
    ...(copy.message
      ? [step('message', TOUR_ANCHORS.classroomMessage, copy.message)]
      : []),
    step('sessions', TOUR_ANCHORS.classroomSessionsTab, copy.sessions),
    step('going-live', GOING_LIVE_ANCHORS, copy.goingLive),
    step('more', TOUR_ANCHORS.classroomMore, copy.more),
    { ...copy.closing },
  ];
  // v2: audience picker, message actions and the classroom "more" menu.
  return { id: `classroom.${role}`, version: 2, steps };
}

export const CLASSROOM_TOURS: Record<TourRole, TourDefinition> = {
  guardian: classroomTour('guardian', {
    welcome: [
      'Welcome to the classroom',
      "Each subject has its own classroom with your child's tutor. Here's a quick look around.",
    ],
    audience: [
      'Choose who sees it',
      'Tap here before sending to choose who can see your message: the whole class or selected people.',
    ],
    attach: ['Share files', 'Tap the paperclip to send photos, PDFs or voice notes.'],
    message: [
      'Reply, react or save',
      'Press and hold any message to reply in a thread, react, copy the text or save it for later.',
    ],
    sessions: [
      'Upcoming and past classes',
      'Tap Sessions to see every upcoming class and look back at past ones.',
    ],
    goingLive: [
      'Join in one tap',
      'Just before class starts, a Join button appears at the top. Tap it to go straight into the online class.',
    ],
    more: [
      'People, files and saved',
      "Tap here to see who's in the class, every file shared, and the messages you've saved.",
    ],
    closing: {
      id: 'after-class',
      title: 'After each class',
      body: "We'll send a quick check-in to Notifications so you can confirm the class took place.",
    },
  }),
  child: classroomTour('child', {
    welcome: [
      'Your classroom',
      'Everything for this class lives here: chat, files and your schedule.',
    ],
    audience: ['Pick who sees it', 'Tap here to choose who can see your message.'],
    attach: ['Send your work', 'Tap the paperclip to send a photo of your homework.'],
    message: [
      'Reply and react',
      'Press and hold a message to reply, add an emoji, copy it or save it for later.',
    ],
    sessions: [
      "When's class?",
      "Tap Sessions to see your next classes and the ones you've already had.",
    ],
    goingLive: [
      'Join your class',
      'When class is about to start, a Join button appears at the top. Tap it to meet your tutor.',
    ],
    more: [
      'Classmates and files',
      "Tap here to see who's in your class, files your tutor shared, and messages you saved.",
    ],
    closing: {
      id: 'after-class',
      title: 'After class',
      body: "You'll get a quick check-in in Notifications to say the class happened.",
    },
  }),
  educator: classroomTour('educator', {
    welcome: [
      'Your classroom',
      "One place for this class's messages, files and sessions.",
    ],
    audience: [
      'Choose your audience',
      'Tap here to post to the whole class, or only to the students and parents you pick.',
    ],
    attach: [
      'Share worksheets',
      'Tap the paperclip to attach PDFs, photos or voice notes.',
    ],
    message: [
      'Reply, react or save',
      'Press and hold a message to reply in a thread, react, copy it or save it to follow up later.',
    ],
    sessions: [
      'Session schedule',
      'Tap Sessions for upcoming sessions and the history of past ones in this class.',
    ],
    goingLive: [
      'Start class quickly',
      'A Join button appears at the top shortly before class. Tap it to open the live room.',
    ],
    more: [
      'Members, files and saved',
      "Tap here to see class members, every file shared, and messages you've saved.",
    ],
    closing: {
      id: 'after-class',
      title: 'Confirm each session',
      body: "After class you'll get a check-in in Notifications. Confirming it keeps records accurate.",
    },
  }),
  staff: classroomTour('staff', {
    welcome: ['Classroom view', "You can see this class's messages and sessions."],
    sessions: [
      'Sessions & reports',
      'Tap Sessions to see upcoming sessions and which past ones were completed or flagged.',
    ],
    goingLive: [
      'Live classes',
      'A Join button appears at the top when a live class is about to start. Tap it to drop in.',
    ],
    more: ['Class details', 'Tap here for members, shared files and saved messages.'],
    closing: {
      id: 'done',
      title: "That's the classroom",
      body: 'You can take this tour again any time from Account.',
    },
  }),
};
