import { TOUR_ANCHORS } from './tour-anchors';
import type { TourDefinition, TourKind, TourRole, TourStep } from './tour-types';

/*
 * One short tour per tab, per role, shown the first time someone lands on
 * that tab. Steps whose control is not on screen for this person (no support
 * channel, no children, no notifications yet) are skipped automatically, so
 * copy must make sense in any subset. Keep titles to a few words and bodies
 * under about 25 words.
 */

type ScreenKind = Exclude<TourKind, 'classroom'>;

function tours(
  kind: ScreenKind,
  steps: Record<TourRole, TourStep[]>,
): Record<TourRole, TourDefinition> {
  return {
    guardian: { id: `${kind}.guardian`, version: 1, steps: steps.guardian },
    child: { id: `${kind}.child`, version: 1, steps: steps.child },
    educator: { id: `${kind}.educator`, version: 1, steps: steps.educator },
    staff: { id: `${kind}.staff`, version: 1, steps: steps.staff },
  };
}

export const HOME_TOURS = tours('home', {
  guardian: [
    {
      id: 'upcoming',
      anchor: TOUR_ANCHORS.homeUpcoming,
      title: 'Upcoming sessions',
      body: "How many of your children's classes are coming up. Tap it to jump to the schedule below.",
    },
    {
      id: 'completed',
      anchor: TOUR_ANCHORS.homeCompleted,
      title: 'Completed sessions',
      body: 'Classes that have finished, and any waiting for you to confirm. Tap it to see the full list.',
    },
    {
      id: 'family-switch',
      anchor: TOUR_ANCHORS.homeFamilySwitch,
      title: "Your child's account",
      body: 'Let your child use this device: tap here to switch to their account, and back again.',
    },
    {
      id: 'support',
      anchor: TOUR_ANCHORS.homeSupport,
      title: "We're here to help",
      body: 'Tap Support to chat with our team about schedules, tutors or anything else.',
    },
  ],
  child: [
    {
      id: 'upcoming',
      anchor: TOUR_ANCHORS.homeUpcoming,
      title: 'Your upcoming classes',
      body: 'How many classes you have coming up. Tap it to see your schedule below.',
    },
    {
      id: 'completed',
      anchor: TOUR_ANCHORS.homeCompleted,
      title: "Classes you've finished",
      body: "Tap it to see every class you've completed.",
    },
    {
      id: 'support',
      anchor: TOUR_ANCHORS.homeSupport,
      title: 'Need help?',
      body: 'Tap Support to ask our team a question.',
    },
  ],
  educator: [
    {
      id: 'upcoming',
      anchor: TOUR_ANCHORS.homeUpcoming,
      title: 'Upcoming sessions',
      body: "How many sessions you're teaching soon. Tap it to jump to your schedule below.",
    },
    {
      id: 'completed',
      anchor: TOUR_ANCHORS.homeCompleted,
      title: 'Completed sessions',
      body: "Sessions you've taught, and any awaiting confirmation. Tap it to see the full list.",
    },
    {
      id: 'support',
      anchor: TOUR_ANCHORS.homeSupport,
      title: 'Need a hand?',
      body: 'Our team is one tap away for schedule changes or questions.',
    },
  ],
  staff: [
    {
      id: 'upcoming',
      anchor: TOUR_ANCHORS.homeUpcoming,
      title: 'Upcoming sessions',
      body: 'Sessions coming up across the academy. Tap it to jump to the schedule below.',
    },
    {
      id: 'completed',
      anchor: TOUR_ANCHORS.homeCompleted,
      title: 'Completed sessions',
      body: 'Finished sessions and any awaiting confirmation. Tap it to see the full list.',
    },
    {
      id: 'support',
      anchor: TOUR_ANCHORS.homeSupport,
      title: 'Support',
      body: 'Open the support channel from here.',
    },
  ],
});

export const MESSAGES_TOURS = tours('messages', {
  guardian: [
    {
      id: 'direct',
      anchor: TOUR_ANCHORS.messagesDirect,
      title: 'Message a tutor',
      body: "Tap Direct Messages to chat one-to-one with your child's tutor. Your child's chats with tutors are here too.",
    },
    {
      id: 'classrooms',
      anchor: TOUR_ANCHORS.messagesClassrooms,
      title: 'Classroom chats',
      body: 'Tap Classrooms to message everyone in a class, including the tutor.',
    },
  ],
  child: [
    {
      id: 'direct',
      anchor: TOUR_ANCHORS.messagesDirect,
      title: 'Chat with your tutor',
      body: 'Tap Direct Messages to message your tutor one-to-one.',
    },
    {
      id: 'classrooms',
      anchor: TOUR_ANCHORS.messagesClassrooms,
      title: 'Your classes',
      body: 'Tap Classrooms to chat with your whole class.',
    },
  ],
  educator: [
    {
      id: 'direct',
      anchor: TOUR_ANCHORS.messagesDirect,
      title: 'Message parents',
      body: 'Tap Direct Messages to message the parents of the students you teach.',
    },
    {
      id: 'classrooms',
      anchor: TOUR_ANCHORS.messagesClassrooms,
      title: 'Your classrooms',
      body: 'Tap Classrooms to post updates, homework and files to a class.',
    },
  ],
  staff: [
    {
      id: 'direct',
      anchor: TOUR_ANCHORS.messagesDirect,
      title: 'Message anyone',
      body: 'Tap Direct Messages to reach any parent or tutor.',
    },
    {
      id: 'classrooms',
      anchor: TOUR_ANCHORS.messagesClassrooms,
      title: 'Every classroom',
      body: 'Tap Classrooms to open any class and read or post.',
    },
  ],
});

const notificationSteps: TourStep[] = [
  {
    id: 'open',
    anchor: TOUR_ANCHORS.inboxFirstItem,
    title: 'Tap to open',
    body: "Tap a notification to go straight to the classroom or chat it's about, or to read the details.",
  },
  {
    id: 'tabs',
    anchor: TOUR_ANCHORS.inboxTabs,
    title: 'Filter by type',
    body: 'Use these tabs to see only class updates or other kinds of notifications.',
  },
];

export const NOTIFICATIONS_TOURS = tours('notifications', {
  guardian: notificationSteps,
  child: notificationSteps,
  educator: notificationSteps,
  staff: notificationSteps,
});

const accountHelpStep: TourStep = {
  id: 'help',
  anchor: TOUR_ANCHORS.accountHelp,
  title: 'Show me around',
  body: 'Forgotten where something is? Tap here for a quick guide to any part of the app.',
};

export const ACCOUNT_TOURS = tours('account', {
  guardian: [
    {
      id: 'profile',
      anchor: TOUR_ANCHORS.accountProfile,
      title: 'Your profile',
      body: 'Update your name, photo and contact details here.',
    },
    accountHelpStep,
  ],
  child: [
    {
      id: 'profile',
      anchor: TOUR_ANCHORS.accountProfile,
      title: 'This is you',
      body: 'Add a profile photo and change your details here.',
    },
    accountHelpStep,
  ],
  educator: [
    {
      id: 'profile',
      anchor: TOUR_ANCHORS.accountProfile,
      title: 'Your tutor profile',
      body: 'Keep your name, photo and details up to date. Families see your name and photo.',
    },
    accountHelpStep,
  ],
  staff: [
    {
      id: 'profile',
      anchor: TOUR_ANCHORS.accountProfile,
      title: 'Your profile',
      body: 'Update your name, photo and details here.',
    },
    accountHelpStep,
  ],
});
