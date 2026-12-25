'use client';

import * as React from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import type { ClassroomStaffTeamVM, TutorTeamsResponse } from '@iconicedu/shared-types';
import { Badge, Button, toast } from '@iconicedu/ui-web';

import {
  AdminFormActions,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffTeamsApi } from '@iconicedu/web/lib/api/staff-teams';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

const teamLabel = (team: ClassroomStaffTeamVM) =>
  `${team.name} · ${team.memberCount} ${team.memberCount === 1 ? 'person' : 'people'}`;

const errorText = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : 'Something went wrong. Try again.';

/**
 * A tutor's home teams (ADR-036 §13): the staff who look after them. Their support questions
 * go to these teams' members who answer support, and their bookings' classrooms join them.
 * Tutors are never members and gain no access.
 */
export function TutorTeamsEditor({
  orgId,
  tutorProfileId,
  teamsHref,
  onSaved,
}: {
  orgId: string;
  tutorProfileId: string;
  teamsHref?: string;
  onSaved?: () => void;
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const fieldId = React.useId();
  const [current, setCurrent] = React.useState<TutorTeamsResponse | null>(null);
  const [teamIds, setTeamIds] = React.useState<string[]>([]);
  const [withClassrooms, setWithClassrooms] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const load = React.useCallback(
    async (isCurrent: () => boolean = () => true) => {
      setError(null);
      try {
        const next = await staffTeamsApi.tutorTeams(api, orgId, tutorProfileId);
        if (!isCurrent()) return;
        setCurrent(next);
        setTeamIds(next.teams.map((team) => team.id));
      } catch (cause) {
        if (isCurrent()) setError(errorText(cause));
      }
    },
    [api, orgId, tutorProfileId],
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
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading teams
      </p>
    );
  }

  const saved = current.teams.map((team) => team.id);
  const changed = !sameIds(teamIds, saved);
  const added = teamIds.some((id) => !saved.includes(id));
  // A team archived since it was given stays listed, so it can be taken off.
  const options = current.teamOptions ?? [];
  const shown = [
    ...options,
    ...current.teams.filter((team) => !options.some((option) => option.id === team.id)),
  ];

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const teams = await staffTeamsApi.saveTutorTeams(api, tutorProfileId, {
        orgId,
        teamIds,
        expectedTeamIds: saved,
        withClassrooms,
      });
      setCurrent({ ...current, teams });
      setTeamIds(teams.map((team) => team.id));
      toast.success('Teams saved.');
      onSaved?.();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  };

  const intro = (
    <p className="text-sm text-muted-foreground">
      The staff who look after this tutor. Their questions go to these teams’ members who
      answer support, and their bookings’ classrooms join them. Tutors are never members
      and gain no access.
    </p>
  );
  const manage = teamsHref ? (
    <p className="text-xs">
      <Link href={teamsHref} className="underline underline-offset-2">
        Manage teams
      </Link>
    </p>
  ) : null;

  if (!current.teamOptions) {
    return (
      <div className="flex flex-col gap-4">
        {intro}
        {current.teams.length ? (
          <ul className="flex flex-wrap gap-2" aria-label="Teams">
            {current.teams.map((team) => (
              <li key={team.id}>
                <Badge variant="secondary">{teamLabel(team)}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No team looks after this tutor.</p>
        )}
        {manage}
      </div>
    );
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4" aria-label="Tutor teams">
      {intro}
      {shown.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {shown.map((team) => {
            const id = `${fieldId}-team-${team.id}`;
            return (
              <AdminToggleField key={team.id} id={id} label={teamLabel(team)}>
                <AdminNativeCheckbox
                  id={id}
                  checked={teamIds.includes(team.id)}
                  disabled={saving}
                  onChange={(event) =>
                    setTeamIds((ids) =>
                      event.target.checked
                        ? [...ids, team.id]
                        : ids.filter((other) => other !== team.id),
                    )
                  }
                />
              </AdminToggleField>
            );
          })}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No teams yet.</p>
      )}
      {added ? (
        <AdminToggleField
          id={`${fieldId}-with-classrooms`}
          label="Also look after the classrooms they’re in now"
          description="New bookings join the tutor’s teams either way."
        >
          <AdminNativeCheckbox
            id={`${fieldId}-with-classrooms`}
            checked={withClassrooms}
            disabled={saving}
            onChange={(event) => setWithClassrooms(event.target.checked)}
          />
        </AdminToggleField>
      ) : null}
      {manage}
      <AdminFormStatus error={error} />
      <AdminFormActions>
        <AdminSubmitButton pending={saving} pendingLabel="Saving…" disabled={!changed}>
          Save teams
        </AdminSubmitButton>
      </AdminFormActions>
    </form>
  );
}
