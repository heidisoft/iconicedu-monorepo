import { openingPermissions } from '@iconicedu/shared-types';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { StaffHomeVM, UserProfileVM } from '@iconicedu/shared-types';

import { enableDedicatedStaff } from '@iconicedu/web/flags';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import type { DashboardHomeInfographicMetrics } from '@iconicedu/web/lib/dashboard/home-infographic-metrics';
import {
  groupByDay,
  homeHeading,
  isOpenSession,
  toHomeSessions,
} from '../home/home-model';
import { StaffHome } from './staff-home';
import { StaffHomeAssignedWork } from './staff-home-assigned-work';
import { attentionRows, setupSteps, staffShortcuts } from './staff-home-model';

type StaffHomeContentProps = {
  supabase: SupabaseClient;
  orgId: string;
  orgSlug: string;
  profile: UserProfileVM | null;
  metrics: DashboardHomeInfographicMetrics;
  now?: Date;
};

/** What staff see on Home: their work queue, the next sessions and the academy's size. */
export async function StaffHomeContent({
  supabase,
  orgId,
  orgSlug,
  profile,
  metrics,
  now = new Date(),
}: StaffHomeContentProps) {
  const api = createApiClient(supabase);
  const loadAssignedWork = async () => {
    const enabled = await enableDedicatedStaff.run({
      identify: { profileId: profile?.ids.id },
    });
    if (!enabled) return undefined;
    return staffAssignmentsApi.mine(api, orgId).catch(() => null);
  };
  const [home, access, assignedWork] = await Promise.all([
    // The sessions below still help when this fails, so the page says so instead of failing.
    api
      .get<StaffHomeVM>(
        `/orgs/${encodeURIComponent(orgId)}/staff-home`,
        {},
        { cache: 'no-store' },
      )
      .catch(() => null),
    getOrgAccess(orgId),
    loadAssignedWork(),
  ]);
  const can = adminPermissionCheck(access ? openingPermissions(access) : undefined);
  const timezone = profile?.prefs.timezone ?? null;
  const { today, thisWeek, nextWeek } = metrics.upcomingSessionsPage;
  const upcoming = [...today.items, ...thisWeek.items, ...nextWeek.items];
  const days = groupByDay(
    toHomeSessions(upcoming, { now, timezone, viewer: 'staff' }),
    timezone,
  );
  const open = (items: typeof upcoming) => items.filter(isOpenSession).length;

  return (
    <StaffHome
      orgId={orgId}
      orgSlug={orgSlug}
      profileId={profile?.ids.id}
      heading={homeHeading(
        now,
        timezone,
        profile?.profile.firstName ?? profile?.profile.displayName,
      )}
      days={days}
      hiddenSessionCount={
        upcoming.length - days.reduce((sum, day) => sum + day.sessions.length, 0)
      }
      sessionCounts={{
        today: open(today.items),
        laterThisWeek: open(thisWeek.items),
        nextWeek: open(nextWeek.items),
      }}
      completion={metrics.sessionCompletionSummary}
      activeClassrooms={home?.activeClassrooms ?? null}
      people={home?.people ?? null}
      assignedWork={
        assignedWork === undefined ? null : (
          <StaffHomeAssignedWork work={assignedWork} orgId={orgId} orgSlug={orgSlug} />
        )
      }
      attention={attentionRows(home?.attention ?? [], orgSlug)}
      attentionIncomplete={home ? home.attentionIncomplete : true}
      setup={setupSteps(home, can, orgSlug)}
      shortcuts={staffShortcuts(can, orgSlug)}
      permissions={{
        invite: can('users.invite'),
        createClassroom: can('classrooms.create'),
        viewAttendance: can('classrooms.attendance'),
        manageSessions: can('classrooms.schedule'),
      }}
      timezone={timezone}
    />
  );
}
