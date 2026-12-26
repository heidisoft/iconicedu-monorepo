import Link from 'next/link';
import { STAFF_TEAM_KIND_DETAILS, type StaffTeamVM } from '@iconicedu/shared-types';
import {
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import {
  lookAfterSummary,
  teamHref,
  teamsHref,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/team-shared';

/**
 * The teams a staff member is on (ADR-040 §5), each with what it looks after and a link
 * to its page, where its members are changed. Permissions stay in Settings → Roles.
 */
export function StaffMemberTeams({
  teams,
  orgSlug,
  canOpen,
}: {
  /** Only the teams this person is on. */
  teams: StaffTeamVM[];
  orgSlug: string;
  /** The reader may open a team's page (`teams.manage` or `staff.assign`). */
  canOpen: boolean;
}) {
  if (!teams.length) {
    return (
      <p className="text-sm text-muted-foreground">
        Not on any team.{' '}
        <Link
          href={teamsHref(orgSlug)}
          className="font-medium text-primary hover:underline"
        >
          See all teams
        </Link>
      </p>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table aria-label="Their teams" className={ADMIN_TABLE_CLASS}>
        <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
          <TableRow>
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>Team</TableHead>
            <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Looks after</TableHead>
            <TableHead
              className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden pr-6 sm:table-cell')}
            >
              Members
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {teams.map((team) => (
            <TableRow key={team.id} className={ADMIN_TABLE_ROW_CLASS}>
              <TableCell className="py-3 pl-6">
                {canOpen ? (
                  <Link
                    href={teamHref(orgSlug, team.id)}
                    className="font-medium hover:underline"
                  >
                    {team.name}
                  </Link>
                ) : (
                  <span className="font-medium">{team.name}</span>
                )}
                {team.kind !== 'custom' ? (
                  <Badge variant="outline" className="ml-2 align-middle">
                    {STAFF_TEAM_KIND_DETAILS[team.kind].label}
                  </Badge>
                ) : null}
                {team.description ? (
                  <p className="max-w-md truncate text-xs text-muted-foreground">
                    {team.description}
                  </p>
                ) : null}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {lookAfterSummary(team)}
              </TableCell>
              <TableCell className="hidden pr-6 text-sm text-muted-foreground sm:table-cell">
                {team.members.length}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
