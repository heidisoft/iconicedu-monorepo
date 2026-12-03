/**
 * Every element a tour can spotlight. Screens pass these to `useTourAnchor` /
 * `TourAnchorView`; tour definitions reference them. Keeping one list makes a
 * renamed or removed anchor a type error instead of a silently skipped step.
 */
export const TOUR_ANCHORS = {
  homeOverview: 'home.overview',
  homeSupport: 'home.support',
  homeProfile: 'home.profile',
  tabMessages: 'tabs.messages',
  tabInbox: 'tabs.inbox',
  classroomMessagesTab: 'classroom.tab.messages',
  classroomSessionsTab: 'classroom.tab.sessions',
  classroomJoin: 'classroom.join',
  classroomNextClass: 'classroom.next-class',
  classroomAttach: 'classroom.attach',
} as const;

export type TourAnchorId = (typeof TOUR_ANCHORS)[keyof typeof TOUR_ANCHORS];
