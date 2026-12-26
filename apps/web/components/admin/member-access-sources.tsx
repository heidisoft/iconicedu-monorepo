import Link from 'next/link';
import {
  ORG_PERMISSION_DETAILS,
  type OrgMemberAccessResponse,
  type OrgMemberAccessTeamVM,
  type RoleKey,
} from '@iconicedu/shared-types';

const ROLE_NAMES: Record<RoleKey, string> = {
  owner: 'Owner',
  admin: 'Admin',
  staff: 'Staff',
  educator: 'Tutor',
  guardian: 'Parent',
  child: 'Student',
};

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** "2 classrooms, 1 family", or nothing yet. */
export function looksAfterSummary(team: OrgMemberAccessTeamVM) {
  const parts = [
    team.classroomCount ? plural(team.classroomCount, 'classroom', 'classrooms') : null,
    team.familyCount ? plural(team.familyCount, 'family', 'families') : null,
    team.tutorCount ? plural(team.tutorCount, 'tutor', 'tutors') : null,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nothing yet';
}

/**
 * Where each of a staff member's permissions comes from (ADR-037): their role, which
 * holds everywhere, or a team, which holds only on what the team looks after.
 */
export function MemberAccessSources({
  access,
  orgSlug,
}: {
  access: OrgMemberAccessResponse;
  orgSlug: string;
}) {
  const role =
    access.customRole?.name ??
    (access.roles.map((key) => ROLE_NAMES[key]).join(', ') || 'No role');
  const fromRole = access.permissions.filter((source) => source.fromRole);
  const fromTeams = access.permissions.filter((source) => !source.fromRole);
  return (
    <div className="flex flex-col gap-6">
      {access.suspended ? (
        <p role="status" className="text-sm text-warning">
          This account is suspended: it may use none of these until it is active again.
        </p>
      ) : null}
      <section aria-labelledby="access-role" className="flex flex-col gap-2">
        <h3 id="access-role" className="text-sm font-medium">
          From their role: {role}
        </h3>
        <p className="text-sm text-muted-foreground">
          These hold everywhere in the workspace.
        </p>
        {fromRole.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {fromRole.map(({ key }) => (
              <li key={key} className="rounded-md border bg-muted/40 px-2 py-0.5 text-xs">
                {ORG_PERMISSION_DETAILS[key].label}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing from their role.</p>
        )}
      </section>
      <section aria-labelledby="access-teams" className="flex flex-col gap-2">
        <h3 id="access-teams" className="text-sm font-medium">
          From their teams
        </h3>
        <p className="text-sm text-muted-foreground">
          These hold only on the classrooms, families and tutors the team looks after.
        </p>
        {fromTeams.length ? (
          <ul className="divide-y rounded-md border">
            {fromTeams.map(({ key, teams }) => (
              <li
                key={key}
                className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-baseline sm:justify-between"
              >
                <span className="text-sm">{ORG_PERMISSION_DETAILS[key].label}</span>
                <span className="text-sm text-muted-foreground">
                  {teams.map((team, index) => (
                    <span key={team.teamId}>
                      {index > 0 ? '; ' : ''}
                      <Link
                        href={`/${orgSlug}/admin/users/teams/${encodeURIComponent(team.teamId)}`}
                        className="text-foreground underline-offset-4 hover:underline"
                      >
                        {team.name}
                      </Link>{' '}
                      ({looksAfterSummary(team)})
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No team gives them anything their role doesn’t.
          </p>
        )}
      </section>
    </div>
  );
}
