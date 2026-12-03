import { TOUR_ANCHORS } from './tour-anchors';
import type { TourDefinition, TourRole } from './tour-types';

/*
 * Welcome tours, one per role, shown the first time someone reaches Home.
 * Steps whose control is not on screen for this person (no support channel,
 * for example) are skipped automatically, so copy must make sense in any
 * subset. Keep titles to a few words and bodies under about 25 words.
 */

const REPLAY_HINT = 'You can take this tour again any time from Account → Help.';

export const WELCOME_TOURS: Record<TourRole, TourDefinition> = {
  guardian: {
    id: 'welcome.guardian',
    version: 1,
    steps: [
      {
        id: 'overview',
        anchor: TOUR_ANCHORS.homeOverview,
        title: 'Your week at a glance',
        body: "Your children's upcoming and completed classes show here. Swipe across to add a child or request a class.",
      },
      {
        id: 'support',
        anchor: TOUR_ANCHORS.homeSupport,
        title: "We're here to help",
        body: 'Tap Support to chat with our team about schedules, tutors or anything else.',
      },
      {
        id: 'messages',
        anchor: TOUR_ANCHORS.tabMessages,
        title: 'Talk to your tutor',
        body: "Message your child's tutor and open each classroom here. You'll also see your child's chats with their tutors.",
      },
      {
        id: 'notifications',
        anchor: TOUR_ANCHORS.tabInbox,
        title: 'Never miss an update',
        body: 'Class reminders, schedule changes and replies land here. Tap one to go straight to the classroom or chat.',
      },
      {
        id: 'profile',
        anchor: TOUR_ANCHORS.homeProfile,
        title: 'Your family & profile',
        body: 'Tap your photo to update your profile, manage your family and choose which alerts you get.',
      },
      { id: 'done', title: "You're all set!", body: REPLAY_HINT },
    ],
  },
  child: {
    id: 'welcome.child',
    version: 1,
    steps: [
      {
        id: 'overview',
        anchor: TOUR_ANCHORS.homeOverview,
        title: 'Your classes',
        body: "Your upcoming classes and progress show here, with today's classes just below.",
      },
      {
        id: 'messages',
        anchor: TOUR_ANCHORS.tabMessages,
        title: 'Chat with your tutor',
        body: 'Ask questions, send homework photos and open your classrooms here.',
      },
      {
        id: 'notifications',
        anchor: TOUR_ANCHORS.tabInbox,
        title: 'Stay in the loop',
        body: 'Reminders and replies show up here. Tap one to go right to it.',
      },
      {
        id: 'support',
        anchor: TOUR_ANCHORS.homeSupport,
        title: 'Need help?',
        body: 'Tap Support to ask our team a question.',
      },
      {
        id: 'profile',
        anchor: TOUR_ANCHORS.homeProfile,
        title: 'This is you',
        body: 'Tap your photo to add a profile picture and change your settings.',
      },
      { id: 'done', title: 'Ready to learn!', body: REPLAY_HINT },
    ],
  },
  educator: {
    id: 'welcome.educator',
    version: 1,
    steps: [
      {
        id: 'overview',
        anchor: TOUR_ANCHORS.homeOverview,
        title: 'Your teaching week',
        body: "The classes you teach and your progress show here. Today's classes are listed just below.",
      },
      {
        id: 'messages',
        anchor: TOUR_ANCHORS.tabMessages,
        title: 'Classrooms & parents',
        body: 'Open a classroom to post to your students, or message the parents of the classes you teach.',
      },
      {
        id: 'notifications',
        anchor: TOUR_ANCHORS.tabInbox,
        title: 'Reminders & updates',
        body: 'Class reminders, schedule changes and replies arrive here. Tap one to go straight to it.',
      },
      {
        id: 'support',
        anchor: TOUR_ANCHORS.homeSupport,
        title: 'Need a hand?',
        body: 'Our team is one tap away for schedule changes or questions.',
      },
      {
        id: 'profile',
        anchor: TOUR_ANCHORS.homeProfile,
        title: 'Your tutor profile',
        body: 'Tap your photo to keep your details up to date. Families see your name and photo.',
      },
      { id: 'done', title: "You're ready to teach", body: REPLAY_HINT },
    ],
  },
  staff: {
    id: 'welcome.staff',
    version: 1,
    steps: [
      {
        id: 'messages',
        anchor: TOUR_ANCHORS.tabMessages,
        title: 'Every conversation',
        body: 'As staff you can open any classroom and message any parent or tutor. Use the filters to find who you need.',
      },
      {
        id: 'notifications',
        anchor: TOUR_ANCHORS.tabInbox,
        title: 'What needs attention',
        body: 'Replies, mentions and session issues show up here. Tap one to jump in.',
      },
      {
        id: 'overview',
        anchor: TOUR_ANCHORS.homeOverview,
        title: 'Across the academy',
        body: 'Upcoming and completed sessions across the academy show here.',
      },
      {
        id: 'profile',
        anchor: TOUR_ANCHORS.homeProfile,
        title: 'Your profile',
        body: 'Tap your photo to manage your profile and notification settings.',
      },
      { id: 'done', title: "You're all set", body: REPLAY_HINT },
    ],
  },
};
