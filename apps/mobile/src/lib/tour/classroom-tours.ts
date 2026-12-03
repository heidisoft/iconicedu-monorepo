import { TOUR_ANCHORS } from './tour-anchors';
import type { TourDefinition, TourRole } from './tour-types';

/*
 * Classroom tours, one per role, shown the first time someone opens a
 * classroom (Home invites them once their class is booked). The Join button
 * only exists close to class time, so the "going live" step falls back to the
 * next-class chip, then the Sessions tab. Completion checks are sent to every
 * participant after class, which the closing cards describe.
 */

const GOING_LIVE_ANCHORS = [
  TOUR_ANCHORS.classroomJoin,
  TOUR_ANCHORS.classroomNextClass,
  TOUR_ANCHORS.classroomSessionsTab,
] as const;

export const CLASSROOM_TOURS: Record<TourRole, TourDefinition> = {
  guardian: {
    id: 'classroom.guardian',
    version: 1,
    steps: [
      {
        id: 'welcome',
        title: 'Welcome to the classroom',
        body: "Each subject has its own classroom with your child's tutor. Here's a quick look around.",
      },
      {
        id: 'messages',
        anchor: TOUR_ANCHORS.classroomMessagesTab,
        title: 'Talk to the tutor',
        body: 'Ask questions and share updates with the tutor and class here.',
      },
      {
        id: 'attach',
        anchor: TOUR_ANCHORS.classroomAttach,
        title: 'Share files',
        body: 'Tap the paperclip to send photos, PDFs or voice notes.',
      },
      {
        id: 'sessions',
        anchor: TOUR_ANCHORS.classroomSessionsTab,
        title: 'Class schedule',
        body: 'Tap Sessions to see every upcoming and past class.',
      },
      {
        id: 'going-live',
        anchor: GOING_LIVE_ANCHORS,
        title: 'Joining class',
        body: 'A Join button appears at the top just before class starts. Tap it to go live.',
      },
      {
        id: 'after-class',
        title: 'After each class',
        body: "We'll send a quick check-in to Notifications so you can confirm the class took place.",
      },
    ],
  },
  child: {
    id: 'classroom.child',
    version: 1,
    steps: [
      {
        id: 'welcome',
        title: 'Your classroom',
        body: 'Everything for this class lives here: chat, files and your schedule.',
      },
      {
        id: 'messages',
        anchor: TOUR_ANCHORS.classroomMessagesTab,
        title: 'Ask anything',
        body: 'Stuck on homework? Ask your tutor here.',
      },
      {
        id: 'attach',
        anchor: TOUR_ANCHORS.classroomAttach,
        title: 'Send your work',
        body: 'Tap the paperclip to send a photo of your homework.',
      },
      {
        id: 'sessions',
        anchor: TOUR_ANCHORS.classroomSessionsTab,
        title: "When's class?",
        body: 'Tap Sessions to see all your classes.',
      },
      {
        id: 'going-live',
        anchor: GOING_LIVE_ANCHORS,
        title: 'Going live',
        body: 'When class is about to start, a Join button appears at the top. Tap it to meet your tutor.',
      },
      {
        id: 'after-class',
        title: 'After class',
        body: "You'll get a quick check-in in Notifications to say the class happened.",
      },
    ],
  },
  educator: {
    id: 'classroom.educator',
    version: 1,
    steps: [
      {
        id: 'welcome',
        title: 'Your classroom',
        body: "One place for this class's messages, files and sessions.",
      },
      {
        id: 'messages',
        anchor: TOUR_ANCHORS.classroomMessagesTab,
        title: 'Post to your class',
        body: 'Share updates, homework and reminders with your class here.',
      },
      {
        id: 'attach',
        anchor: TOUR_ANCHORS.classroomAttach,
        title: 'Share worksheets',
        body: 'Tap the paperclip to attach PDFs, photos or voice notes.',
      },
      {
        id: 'sessions',
        anchor: TOUR_ANCHORS.classroomSessionsTab,
        title: 'Session schedule',
        body: 'Tap Sessions for upcoming and past sessions in this class.',
      },
      {
        id: 'going-live',
        anchor: GOING_LIVE_ANCHORS,
        title: 'Start class',
        body: 'A Join button appears at the top shortly before class. Tap it to open the live room.',
      },
      {
        id: 'after-class',
        title: 'Confirm each session',
        body: "After class you'll get a check-in in Notifications. Confirming it keeps records accurate.",
      },
    ],
  },
  staff: {
    id: 'classroom.staff',
    version: 1,
    steps: [
      {
        id: 'welcome',
        title: 'Classroom view',
        body: "You can see this class's messages and sessions.",
      },
      {
        id: 'sessions',
        anchor: TOUR_ANCHORS.classroomSessionsTab,
        title: 'Sessions & reports',
        body: 'Tap Sessions to see which sessions were completed or flagged.',
      },
      {
        id: 'going-live',
        anchor: GOING_LIVE_ANCHORS,
        title: 'Live classes',
        body: 'A Join button appears at the top when a live class is about to start.',
      },
      {
        id: 'done',
        title: "That's the classroom",
        body: 'You can see this again any time from Account → Help.',
      },
    ],
  },
};
