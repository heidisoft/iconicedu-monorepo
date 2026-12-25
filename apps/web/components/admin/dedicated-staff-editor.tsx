'use client';

import * as React from 'react';
import Link from 'next/link';
import { Loader2, TriangleAlert, X } from 'lucide-react';
import {
  ORG_PERMISSION_DETAILS,
  STAFF_ASSIGNMENT_TEAM_MAX,
  missingStaffPermissions,
  suggestFamilyLead,
  type ClassroomStaffTeamVM,
  type StaffAssignmentTarget,
  type StaffAssignmentVM,
  type StaffAssignmentsResponse,
  type StaffCandidateVM,
} from '@iconicedu/shared-types';
import { Badge, Button, toast } from '@iconicedu/ui-web';
import { formatCalendarDay } from '@iconicedu/utils';

import {
  AdminField,
  AdminFieldGroup,
  AdminFormActions,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { FamilyContactSetting } from '@iconicedu/web/components/admin/family-contact-setting';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { staffTeamsApi } from '@iconicedu/web/lib/api/staff-teams';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Person = Omit<StaffCandidateVM, 'accountId' | 'familiesLed' | 'awayUntil'> & {
  active: boolean;
  awayUntil?: string | null;
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

function isConflict(error: unknown) {
  return (error as { status?: number } | null)?.status === 409;
}

const roleOf = (staff: StaffAssignmentVM[], role: StaffAssignmentVM['role']) =>
  staff.filter((person) => person.role === role).map((person) => person.profileId);

const sameIds = (a: readonly string[], b: readonly string[]) =>
  [...a].sort().join() === [...b].sort().join();

const teamLabel = (team: ClassroomStaffTeamVM) =>
  `${team.name} · ${team.memberCount} ${team.memberCount === 1 ? 'person' : 'people'}`;

function AwayNote({ person }: { person: Person }) {
  return person.active && person.awayUntil ? (
    <p className="text-xs text-muted-foreground">
      {person.displayName} is away until {formatCalendarDay(person.awayUntil)}. Others are
      told until then.
    </p>
  ) : null;
}

/** What this person can't act on, so an admin can choose someone else or fix the role. */
export function PersonWarning({
  person,
  kind,
}: {
  person: Person;
  kind: 'family' | 'classroom';
}) {
  const missing = person.active ? missingStaffPermissions(kind, person.permissions) : [];
  if (person.active && !missing.length) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs text-warning">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>
        {person.active
          ? `${person.displayName}’s role is missing: ${missing
              .map((key) => ORG_PERMISSION_DETAILS[key].label)
              .join(', ')}.`
          : `${person.displayName} can’t act now: their account is suspended, removed or no longer staff.`}
      </span>
    </p>
  );
}

/**
 * The lead and team of one family or classroom (ADR-029). It loads and saves on its own.
 * People without `staff.assign` see who is assigned; the API refuses their changes.
 *
 * A classroom's team comes from staff teams, chosen here (ADR-036 §2): it has no picker
 * for people. Anyone added to it directly before stays listed, so they can be removed.
 */
export function DedicatedStaffEditor({
  orgId,
  target,
  onSaved,
  teamsHref,
}: {
  orgId: string;
  target: StaffAssignmentTarget;
  onSaved?: () => void;
  /** Where staff teams are managed (ADR-036), linked from a classroom's teams. */
  teamsHref?: string;
}) {
  const fieldId = React.useId();
  const { familyId, learningSpaceId } = target;
  const kind = familyId ? 'family' : 'classroom';
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [current, setCurrent] = React.useState<StaffAssignmentsResponse | null>(null);
  const [candidates, setCandidates] = React.useState<StaffCandidateVM[]>([]);
  const [lead, setLead] = React.useState('');
  const [team, setTeam] = React.useState<string[]>([]);
  const [teamIds, setTeamIds] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [stale, setStale] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  const show = React.useCallback((next: StaffAssignmentsResponse) => {
    setCurrent(next);
    setLead(roleOf(next.staff, 'lead')[0] ?? '');
    setTeam(roleOf(next.staff, 'team'));
    setTeamIds(next.teams.map((staffTeam) => staffTeam.id));
    setStale(false);
    setError(null);
  }, []);

  const load = React.useCallback(
    async (isCurrent: () => boolean = () => true) => {
      setError(null);
      try {
        const next = await staffAssignmentsApi.get(
          api,
          orgId,
          familyId ? { familyId } : { learningSpaceId: learningSpaceId! },
        );
        const people = next.canAssign
          ? await staffAssignmentsApi.candidates(api, orgId)
          : [];
        if (!isCurrent()) return;
        setCandidates(people);
        show(next);
      } catch (cause) {
        if (isCurrent()) setError(errorMessage(cause));
      }
    },
    [api, orgId, familyId, learningSpaceId, show],
  );

  React.useEffect(() => {
    let live = true;
    void load(() => live);
    return () => {
      live = false;
    };
  }, [load]);

  if (!current) {
    return error ? (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    ) : (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading dedicated staff
      </p>
    );
  }

  // Someone assigned who can no longer act isn't a candidate, but still has to show.
  const people = new Map<string, Person>([
    ...current.staff.map((person) => [person.profileId, person] as const),
    ...candidates.map(
      (person) =>
        [
          person.profileId,
          {
            ...person,
            active: true,
            awayUntil:
              person.awayUntil ??
              current.staff.find((assigned) => assigned.profileId === person.profileId)
                ?.awayUntil,
          },
        ] as const,
    ),
  ]);
  const leadPerson = people.get(lead);
  // Only a suggestion for a family with no lead: the admin still chooses and saves.
  const suggested = kind === 'family' && !lead ? suggestFamilyLead(candidates) : null;
  const chooseLead = (next: string) => {
    setLead(next);
    setTeam((ids) => ids.filter((id) => id !== next));
  };
  const addable = candidates.filter(
    ({ profileId }) => profileId !== lead && !team.includes(profileId),
  );
  const staffChanged =
    lead !== (roleOf(current.staff, 'lead')[0] ?? '') ||
    !sameIds(team, roleOf(current.staff, 'team'));
  const savedTeamIds = current.teams.map((staffTeam) => staffTeam.id);
  const teamsChanged = !sameIds(teamIds, savedTeamIds);
  const changed = staffChanged || teamsChanged;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      let next = current;
      if (staffChanged) {
        next = await staffAssignmentsApi.save(api, {
          orgId,
          ...target,
          leadProfileId: lead || null,
          teamProfileIds: team,
          version: current.version,
        });
      }
      if (teamsChanged && learningSpaceId) {
        const teams = await staffTeamsApi.saveClassroomTeams(api, learningSpaceId, {
          orgId,
          teamIds,
          expectedTeamIds: savedTeamIds,
        });
        next = { ...next, teams };
      }
      show(next);
      toast.success('Dedicated staff saved.');
      onSaved?.();
    } catch (cause) {
      setStale(isConflict(cause));
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const intro = (
    <p className="text-sm text-muted-foreground">
      The people who look after this {kind}. This doesn’t change what anyone can see or
      do: that comes from their role.
    </p>
  );

  const contactSetting = (
    <FamilyContactSetting
      key={current.contactRule ?? ''}
      orgId={orgId}
      target={target}
      initial={current.contactRule}
      organizationRule={current.organizationContactRule}
      canChange={current.canAssign}
    />
  );

  const directTeam = team.length ? (
    <ul className="flex flex-col gap-2">
      {team.map((id) => {
        const person = people.get(id);
        if (!person) return null;
        return (
          <li key={id} className="rounded-xl border px-3 py-2">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">{person.displayName}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={saving}
                aria-label={`Remove ${person.displayName} from the team`}
                onClick={() => setTeam((ids) => ids.filter((other) => other !== id))}
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
            <PersonWarning person={person} kind={kind} />
            <AwayNote person={person} />
          </li>
        );
      })}
    </ul>
  ) : null;

  const teamChoices = current.teamOptions ?? [];
  // A team archived since it was given stays listed, so it can be taken off.
  const shownTeams = [
    ...teamChoices,
    ...current.teams.filter(
      (staffTeam) => !teamChoices.some((option) => option.id === staffTeam.id),
    ),
  ];
  const teamsSection = (
    <section aria-labelledby={`${fieldId}-teams`} className="space-y-2">
      <h3 id={`${fieldId}-teams`} className="text-sm font-medium">
        Teams
      </h3>
      <p className="text-xs text-muted-foreground">
        Everyone on these teams is this classroom’s team: they see it in their lists and
        hear about it after the lead.
      </p>
      {current.teamOptions ? (
        shownTeams.length ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {shownTeams.map((staffTeam) => {
              const id = `${fieldId}-team-${staffTeam.id}`;
              return (
                <AdminToggleField key={staffTeam.id} id={id} label={teamLabel(staffTeam)}>
                  <AdminNativeCheckbox
                    id={id}
                    checked={teamIds.includes(staffTeam.id)}
                    disabled={saving}
                    onChange={(event) =>
                      setTeamIds((ids) =>
                        event.target.checked
                          ? [...ids, staffTeam.id]
                          : ids.filter((other) => other !== staffTeam.id),
                      )
                    }
                  />
                </AdminToggleField>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No teams yet.</p>
        )
      ) : current.teams.length ? (
        <ul className="flex flex-wrap gap-2">
          {current.teams.map((staffTeam) => (
            <li key={staffTeam.id}>
              <Badge variant="secondary">{teamLabel(staffTeam)}</Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          No team looks after this classroom.
        </p>
      )}
      {teamsHref ? (
        <p className="text-xs">
          <Link href={teamsHref} className="underline underline-offset-2">
            Manage teams
          </Link>
        </p>
      ) : null}
    </section>
  );

  if (!current.canAssign) {
    return (
      <div className="flex flex-col gap-4">
        {intro}
        {current.staff.length ? (
          <ul className="flex flex-col gap-2">
            {current.staff.map((person) => (
              <li key={person.profileId} className="flex items-center gap-2 text-sm">
                <span>{person.displayName}</span>
                <Badge variant="outline">
                  {person.role === 'lead' ? 'Lead' : 'Team'}
                </Badge>
                {person.active ? null : <Badge variant="secondary">Not active</Badge>}
                <AwayNote person={person} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">Nobody is assigned yet.</p>
        )}
        {kind === 'classroom' ? teamsSection : null}
        {contactSetting}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={save} className="flex flex-col gap-4">
        {intro}
        <AdminFieldGroup>
          <AdminField
            id={`${fieldId}-lead`}
            label="Lead"
            description="The one person responsible."
          >
            <AdminNativeSelect
              id={`${fieldId}-lead`}
              value={lead}
              disabled={saving}
              onChange={(event) => chooseLead(event.target.value)}
            >
              <option value="">No lead</option>
              {[...people.values()]
                // Only the current lead may be someone who can't act.
                .filter((person) => person.active || person.profileId === lead)
                .map((person) => (
                  <option key={person.profileId} value={person.profileId}>
                    {person.displayName}
                  </option>
                ))}
            </AdminNativeSelect>
            {suggested ? (
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span>
                  Suggested: {suggested.displayName}, who leads{' '}
                  {suggested.familiesLed === 1
                    ? '1 family'
                    : `${suggested.familiesLed} families`}
                  , the fewest of those who answer support.
                </span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  disabled={saving}
                  onClick={() => chooseLead(suggested.profileId)}
                >
                  Make {suggested.displayName} the lead
                </Button>
              </p>
            ) : null}
            {leadPerson ? <PersonWarning person={leadPerson} kind={kind} /> : null}
            {leadPerson ? <AwayNote person={leadPerson} /> : null}
          </AdminField>
          {kind === 'family' ? (
            <AdminField
              id={`${fieldId}-team`}
              label="Team"
              description="Optional. They help the lead and cover for them."
            >
              {directTeam}
              <AdminNativeSelect
                id={`${fieldId}-team`}
                value=""
                disabled={
                  saving || !addable.length || team.length >= STAFF_ASSIGNMENT_TEAM_MAX
                }
                onChange={(event) => {
                  const added = event.target.value;
                  if (added) setTeam((ids) => [...ids, added]);
                }}
              >
                <option value="">
                  {addable.length ? 'Add someone to the team' : 'Nobody else to add'}
                </option>
                {addable.map((person) => (
                  <option key={person.profileId} value={person.profileId}>
                    {person.displayName}
                  </option>
                ))}
              </AdminNativeSelect>
            </AdminField>
          ) : team.length ? (
            <section aria-labelledby={`${fieldId}-direct`} className="space-y-2">
              <h3 id={`${fieldId}-direct`} className="text-sm font-medium">
                Added directly
              </h3>
              <p className="text-xs text-muted-foreground">
                Classrooms get their team from the teams below. Remove these people, or
                put them on a team.
              </p>
              {directTeam}
            </section>
          ) : null}
        </AdminFieldGroup>
        {kind === 'classroom' ? teamsSection : null}
        {error ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-destructive">{error}</p>
            {stale ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void load()}
              >
                Reload
              </Button>
            ) : null}
          </div>
        ) : null}
        <AdminFormActions>
          <AdminSubmitButton
            pending={saving}
            pendingLabel="Saving…"
            disabled={!changed || stale}
          >
            Save staff
          </AdminSubmitButton>
        </AdminFormActions>
      </form>
      {contactSetting}
    </div>
  );
}
