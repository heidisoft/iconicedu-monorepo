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
  version = 1,
): Record<TourRole, TourDefinition> {
  return {
    guardian: { id: `${kind}.guardian`, version, steps: steps.guardian },
    child: { id: `${kind}.child`, version, steps: steps.child },
    educator: { id: `${kind}.educator`, version, steps: steps.educator },
    staff: { id: `${kind}.staff`, version, steps: steps.staff },
  };
}

/**
 * Home is the first tour anyone sees, so it doubles as a map of the app:
 * the overview, then each tab, then (parents) handing the device to a child,
 * then Support.
 */
function homeSteps(copy: {
  overview: [string, string];
  messages: [string, string];
  notifications: [string, string];
  account: [string, string];
  familySwitch?: [string, string];
  support: [string, string];
}): TourStep[] {
  const step = (
    id: string,
    anchor: TourStep['anchor'],
    [title, body]: [string, string],
  ): TourStep => ({ id, anchor, title, body });
  return [
    step('overview', TOUR_ANCHORS.homeOverview, copy.overview),
    step('messages-tab', TOUR_ANCHORS.homeMessagesTab, copy.messages),
    step('notifications-tab', TOUR_ANCHORS.homeNotificationsTab, copy.notifications),
    step('account-tab', TOUR_ANCHORS.homeAccountTab, copy.account),
    ...(copy.familySwitch
      ? [step('family-switch', TOUR_ANCHORS.homeFamilySwitch, copy.familySwitch)]
      : []),
    step('support', TOUR_ANCHORS.homeSupport, copy.support),
  ];
}

export const HOME_TOURS = tours(
  'home',
  {
    guardian: homeSteps({
      overview: [
        'Your sessions at a glance',
        'Upcoming and completed sessions for all your children live here. Tap a tile for the full schedule or session history.',
      ],
      messages: [
        'Messages',
        "Chat one-to-one with your child's tutor, or with everyone in their classroom.",
      ],
      notifications: [
        'Notifications',
        'Class reminders, session updates and announcements arrive here, so nothing important slips by.',
      ],
      account: [
        'Your account',
        'Manage your profile, family and settings, and replay these guides whenever you need them.',
      ],
      familySwitch: [
        'Hand over to your child',
        "Switch to your child's account so they can join classes and chat with tutors on this device. Switch back anytime.",
      ],
      support: [
        "We're here to help",
        'Questions about schedules, tutors or anything else? Tap Support to message our team directly.',
      ],
    }),
    child: homeSteps({
      overview: [
        'Your classes at a glance',
        "See how many classes are coming up and how many you've finished. Tap a tile to see more.",
      ],
      messages: [
        'Chat with your tutor',
        'Message your tutor or your whole class from here.',
      ],
      notifications: [
        'Notifications',
        'Class reminders and updates from your tutor show up here.',
      ],
      account: [
        'Your profile',
        'Add a photo, update your details and replay these guides anytime.',
      ],
      support: ['Need help?', 'Tap Support to ask our team anything.'],
    }),
    educator: homeSteps({
      overview: [
        'Your teaching overview',
        'Upcoming and completed sessions at a glance, including any awaiting confirmation. Tap a tile for details.',
      ],
      messages: [
        'Messages',
        'Message parents directly, or post updates, homework and files to your classrooms.',
      ],
      notifications: [
        'Notifications',
        'Session reminders, confirmations and classroom activity arrive here.',
      ],
      account: [
        'Your account',
        'Keep your tutor profile up to date and replay these guides anytime.',
      ],
      support: [
        'Need a hand?',
        'Contact our team about schedule changes or anything else you need.',
      ],
    }),
    staff: homeSteps({
      overview: [
        'Academy overview',
        'Upcoming and completed sessions across the academy, including any awaiting confirmation. Tap a tile for details.',
      ],
      messages: [
        'Messages',
        'Reach any parent or tutor directly, or open any classroom to read and post.',
      ],
      notifications: [
        'Notifications',
        'Session updates and activity from across the academy arrive here.',
      ],
      account: [
        'Your account',
        'Manage your profile and settings, and replay these guides anytime.',
      ],
      support: ['Support channel', 'Jump straight into the support channel from here.'],
    }),
  },
  // v2: overview row, tab walkthrough and Support replaced the tile-by-tile tour.
  2,
);

/** Shared by every role: the list works the same for everyone. */
const messagesAllStep: TourStep = {
  id: 'all',
  anchor: TOUR_ANCHORS.messagesAll,
  title: 'All your conversations',
  body: 'Every recent conversation in one place, with unread chats at the top, so you can stay up to date.',
};

const messagesListSteps: TourStep[] = [
  {
    id: 'swipe',
    anchor: TOUR_ANCHORS.messagesConversationSwipe,
    title: 'Swipe for more options',
    body: 'Swipe a chat left to hide it or see more options. Swipe right to mark it read or unread.',
  },
  {
    id: 'mark-all-read',
    anchor: TOUR_ANCHORS.messagesMarkAllRead,
    title: 'Catch up in one tap',
    body: "Tap Mark all read to clear every unread conversation in the list you're viewing.",
  },
];

export const MESSAGES_TOURS = tours(
  'messages',
  {
    guardian: [
      messagesAllStep,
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
      ...messagesListSteps,
    ],
    child: [
      messagesAllStep,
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
      ...messagesListSteps,
    ],
    educator: [
      messagesAllStep,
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
      ...messagesListSteps,
    ],
    staff: [
      messagesAllStep,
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
      ...messagesListSteps,
    ],
  },
  // v2: adds the All filter, swiping a conversation and Mark all read.
  2,
);

const notificationSteps: TourStep[] = [
  {
    id: 'tab-all',
    anchor: TOUR_ANCHORS.inboxTabAll,
    title: 'Everything in one place',
    body: 'All shows every notification together, so nothing important slips past you.',
  },
  {
    id: 'tab-classes',
    anchor: TOUR_ANCHORS.inboxTabClasses,
    title: 'Class updates',
    body: 'Session reminders, schedule changes and news from your classrooms.',
  },
  {
    id: 'tab-payment',
    anchor: TOUR_ANCHORS.inboxTabPayment,
    title: 'Payments',
    body: 'Billing and payment updates for your account.',
  },
  {
    id: 'tab-system',
    anchor: TOUR_ANCHORS.inboxTabSystem,
    title: 'Account and app notices',
    body: 'Important updates about your account and the app.',
  },
  {
    id: 'open',
    anchor: TOUR_ANCHORS.inboxFirstItem,
    title: 'Tap to open',
    body: "Tap a notification to go straight to the classroom or chat it's about, or to read the details.",
  },
  {
    id: 'mark-all-read',
    anchor: TOUR_ANCHORS.inboxMarkAllRead,
    title: 'Clear them all at once',
    body: "Tap Mark all read to clear every unread notification in the tab you're viewing.",
  },
];

export const NOTIFICATIONS_TOURS = tours(
  'notifications',
  {
    guardian: notificationSteps,
    child: notificationSteps,
    educator: notificationSteps,
    staff: notificationSteps,
  },
  // v2: walks each filter tab, then a notification, then Mark all read.
  2,
);

const accountHelpStep: TourStep = {
  id: 'help',
  anchor: TOUR_ANCHORS.accountHelp,
  title: 'Show me around',
  body: 'Forgotten where something is? Tap here for a quick guide to any part of the app.',
};

export const ACCOUNT_TOURS = tours(
  'account',
  {
    guardian: [
      {
        id: 'family-switch',
        anchor: TOUR_ANCHORS.accountFamilySwitch,
        title: 'Switch to your child',
        body: 'Hand this device to your child: switch to their account so they can join classes and chat with tutors.',
      },
      {
        id: 'profile',
        anchor: TOUR_ANCHORS.accountProfile,
        title: 'Profile and location',
        body: 'Update your name and photo in Profile, and your country and city in Location.',
      },
      {
        id: 'family',
        anchor: TOUR_ANCHORS.accountFamily,
        title: 'Your family',
        body: 'See your linked children, add a new child or invite one by email.',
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
  },
  // v2: parents also see switching to a child and Family.
  2,
);
