/**
 * Every element a tour can spotlight. Screens pass these to `useTourAnchor` /
 * `TourAnchorView`; tour definitions reference them. Keeping one list makes a
 * renamed or removed anchor a type error instead of a silently skipped step.
 */
export const TOUR_ANCHORS = {
  homeOverview: 'home.overview',
  homeMessagesTab: 'home.tab.messages',
  homeNotificationsTab: 'home.tab.notifications',
  homeAccountTab: 'home.tab.account',
  homeFamilySwitch: 'home.family-switch',
  homeSupport: 'home.support',
  messagesAll: 'messages.all',
  messagesDirect: 'messages.direct',
  messagesClassrooms: 'messages.classrooms',
  messagesConversationSwipe: 'messages.conversation-swipe',
  messagesMarkAllRead: 'messages.mark-all-read',
  inboxFirstItem: 'inbox.first-item',
  inboxTabAll: 'inbox.tab.all',
  inboxTabClasses: 'inbox.tab.classes',
  inboxTabPayment: 'inbox.tab.payment',
  inboxTabSystem: 'inbox.tab.system',
  inboxMarkAllRead: 'inbox.mark-all-read',
  accountFamilySwitch: 'account.family-switch',
  accountProfile: 'account.profile',
  accountFamily: 'account.family',
  accountHelp: 'account.help',
  classroomSessionsTab: 'classroom.tab.sessions',
  classroomJoin: 'classroom.join',
  classroomNextClass: 'classroom.next-class',
  classroomAttach: 'classroom.attach',
  classroomAudience: 'classroom.audience',
  classroomMessage: 'classroom.message',
  classroomMore: 'classroom.more',
} as const;

export type TourAnchorId = (typeof TOUR_ANCHORS)[keyof typeof TOUR_ANCHORS];
