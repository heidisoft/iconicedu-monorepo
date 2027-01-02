import { randomUUID } from 'node:crypto';
import {
  ORG_PERMISSION_DETAILS,
  isStaffTeamPermissionKey,
  type StaffTeamPermissionKey,
} from '@iconicedu/shared-types';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/** One member's access through a team, before and after a save (ADR-037 §7). */
export type TeamAccessChange = {
  profileId: string;
  gained: StaffTeamPermissionKey[];
  lost: StaffTeamPermissionKey[];
  /** Same permissions, on different classrooms, families or tutors. */
  looksAfterChanged: boolean;
};

type TeamState = { memberProfileIds: readonly string[]; permissions: readonly string[] };

const keysOf = (values: readonly string[]) =>
  values.filter(isStaffTeamPermissionKey) as StaffTeamPermissionKey[];

/**
 * Who gains or loses access through a team, and what: joining or leaving one that grants
 * something, its permissions changing, or what it looks after changing while it grants
 * something. An archived team is `after` with nobody on it.
 */
export function teamAccessChanges(
  before: TeamState,
  after: TeamState,
  looksAfterChanged: boolean,
): TeamAccessChange[] {
  const was = keysOf(before.permissions);
  const now = keysOf(after.permissions);
  const people = [...new Set([...before.memberProfileIds, ...after.memberProfileIds])];
  return people
    .map((profileId) => {
      const had = before.memberProfileIds.includes(profileId) ? was : [];
      const has = after.memberProfileIds.includes(profileId) ? now : [];
      return {
        profileId,
        gained: has.filter((key) => !had.includes(key)),
        lost: had.filter((key) => !has.includes(key)),
        looksAfterChanged:
          looksAfterChanged &&
          before.memberProfileIds.includes(profileId) &&
          after.memberProfileIds.includes(profileId) &&
          now.length > 0,
      };
    })
    .filter(
      (change) => change.gained.length || change.lost.length || change.looksAfterChanged,
    );
}

/** Tells each member whose access changed, but not the person who changed it. */
export async function publishTeamAccessNotices(
  supabase: SupabaseServiceClient,
  input: {
    orgId: string;
    teamName: string;
    actorAccountId: string;
    changes: TeamAccessChange[];
  },
): Promise<void> {
  if (!input.changes.length) return;
  const { data, error } = await supabase
    .from('profiles')
    .select('id')
    .eq('org_id', input.orgId)
    .eq('account_id', input.actorAccountId)
    .returns<Array<{ id: string }>>();
  if (error) throw new Error(error.message);
  const actor = new Set((data ?? []).map((row) => row.id));
  const change = randomUUID();
  await Promise.all(
    input.changes
      .filter(({ profileId }) => !actor.has(profileId))
      .map(({ profileId, gained, lost, looksAfterChanged }) =>
        publishActivityEvent({
          supabase,
          orgId: input.orgId,
          eventType: 'staff_team.access_changed',
          sourceKind: 'system',
          scope: { kind: 'user', userId: profileId },
          audienceRules: [{ kind: 'users_only', userIds: [profileId] }],
          payload: { teamName: input.teamName, gained, lost, looksAfterChanged },
          dedupeKey: `staff_team.access_changed:${change}:${profileId}`,
        }),
      ),
  );
}

// Permission names as the Roles page shows them ("View classrooms", "Attendance").
const labels = (keys: unknown) =>
  (Array.isArray(keys) ? keys : [])
    .filter(isStaffTeamPermissionKey)
    .map((key) => ORG_PERMISSION_DETAILS[key].label);

export function teamAccessCopy(payload: Record<string, unknown>) {
  const team =
    typeof payload.teamName === 'string' && payload.teamName
      ? payload.teamName
      : 'a team';
  const gained = labels(payload.gained);
  const lost = labels(payload.lost);
  const parts = [
    gained.length ? `Added: ${gained.join(', ')}.` : null,
    lost.length ? `Taken away: ${lost.join(', ')}.` : null,
    !gained.length && !lost.length && payload.looksAfterChanged
      ? 'It looks after different classrooms, families or tutors now.'
      : null,
  ].filter(Boolean);
  return {
    title: `What you can do through ${team} changed`,
    summary: parts.join(' ') || 'Open Home to see what is yours.',
  };
}
