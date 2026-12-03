/**
 * Every element a tour can spotlight. Screens pass these to `useTourAnchor` /
 * `TourAnchorView`; tour definitions reference them. Keeping one list makes a
 * renamed or removed anchor a type error instead of a silently skipped step.
 */
export const TOUR_ANCHORS = {
  homeUpcoming: 'home.upcoming',
  homeCompleted: 'home.completed',
  homeFamilySwitch: 'home.family-switch',
  homeSupport: 'home.support',
  messagesDirect: 'messages.direct',
  messagesClassrooms: 'messages.classrooms',
  inboxFirstItem: 'inbox.first-item',
  inboxTabs: 'inbox.tabs',
  accountProfile: 'account.profile',
  accountHelp: 'account.help',
  classroomMessagesTab: 'classroom.tab.messages',
  classroomSessionsTab: 'classroom.tab.sessions',
  classroomJoin: 'classroom.join',
  classroomNextClass: 'classroom.next-class',
  classroomAttach: 'classroom.attach',
} as const;

export type TourAnchorId = (typeof TOUR_ANCHORS)[keyof typeof TOUR_ANCHORS];
