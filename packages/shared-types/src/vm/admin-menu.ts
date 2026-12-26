'use strict';

export type AdminMenuIconKey =
  | 'users'
  | 'learning_spaces'
  | 'class_schedules'
  | 'channels'
  | 'settings'
  | 'moderation'
  | 'community'
  | 'system'
  | 'assessments'
  | 'billing'
  | 'reports'
  | 'support';

/**
 * One entry in the Administration menu under the logo: a single link to an admin area.
 * The area's own pages are reached from its side menu on the page.
 */
export interface AdminMenuSectionVM {
  title: string;
  iconKey: AdminMenuIconKey;
  /** The area's main page. */
  url: string;
  /** Other path prefixes in the area, so the entry stays highlighted on them. The longest match wins. */
  activePaths?: string[];
}

export type AdminMenuSection = AdminMenuSectionVM;
