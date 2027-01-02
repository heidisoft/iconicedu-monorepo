import type { FamilyContactVM, UserProfileVM } from '@iconicedu/shared-types';

import {
  groupByDay,
  homeHeading,
  isOpenSession,
  toHomeSessions,
} from '@iconicedu/web/app/(app)/[orgSlug]/home/home-model';
import type { DashboardHomeInfographicMetrics } from '@iconicedu/web/lib/dashboard/home-infographic-metrics';
import { MemberHome } from './member-home';
import {
  childrenWithNextSession,
  memberShortcuts,
  memberViewer,
  parentChildren,
} from './member-home-model';

export function MemberHomeContent({
  orgId,
  orgSlug,
  profile,
  metrics,
  contacts = [],
  isOrgAdmin,
  canManageSessions = false,
  now = new Date(),
}: {
  orgId: string;
  orgSlug: string;
  profile: UserProfileVM | null;
  metrics: DashboardHomeInfographicMetrics;
  /** Parents only: the staff who look after them. */
  contacts?: FamilyContactVM[];
  /** Also holds an admin role, so the completion totals cover the academy. */
  isOrgAdmin: boolean;
  /** Their admin role may also manage schedules. */
  canManageSessions?: boolean;
  now?: Date;
}) {
  const viewer = memberViewer(profile?.kind);
  const timezone = profile?.prefs.timezone ?? null;
  const children = parentChildren(profile);
  const { today, thisWeek, nextWeek } = metrics.upcomingSessionsPage;
  const sessions = toHomeSessions(
    [...today.items, ...thisWeek.items, ...nextWeek.items],
    { now, timezone, viewer, childIds: children.map(({ id }) => id) },
  );
  const next = sessions.find(({ item }) => isOpenSession(item)) ?? null;
  const later = sessions.filter((session) => session !== next);
  const days = groupByDay(later, timezone);

  return (
    <MemberHome
      orgId={orgId}
      orgSlug={orgSlug}
      profileId={profile?.ids.id}
      viewer={viewer}
      canManageSessions={canManageSessions}
      timezone={timezone}
      heading={homeHeading(
        now,
        timezone,
        profile?.profile.firstName ?? profile?.profile.displayName,
      )}
      next={next}
      days={days}
      hiddenSessionCount={
        later.length - days.reduce((sum, day) => sum + day.sessions.length, 0)
      }
      openThisWeek={[...today.items, ...thisWeek.items].filter(isOpenSession).length}
      completion={metrics.sessionCompletionSummary}
      completionOrgWide={isOrgAdmin}
      toConfirm={metrics.completedSessionsPending}
      childrenList={childrenWithNextSession(children, sessions)}
      activeStudents={
        viewer === 'tutor' ? metrics.metricsByRole.tutors.activeSubjectsCount : null
      }
      contacts={viewer === 'parent' ? contacts : []}
      shortcuts={memberShortcuts(viewer, orgSlug)}
    />
  );
}
