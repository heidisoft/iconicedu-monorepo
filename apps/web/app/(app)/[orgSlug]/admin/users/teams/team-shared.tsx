'use client';

import * as React from 'react';
import type { StaffTeamVM } from '@iconicedu/shared-types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@iconicedu/ui-web';

/** The Teams list. */
export const teamsHref = (orgSlug: string) => `/${orgSlug}/admin/users/teams`;
/** A team's own page, where it is edited. */
export const teamHref = (orgSlug: string, teamId: string) =>
  `${teamsHref(orgSlug)}/${encodeURIComponent(teamId)}`;
/** The page that creates a team. */
export const newTeamHref = (orgSlug: string) => `${teamsHref(orgSlug)}/new`;

export const errorText = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : 'Something went wrong. Try again.';

export const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
export const classes = (count: number) =>
  `${count} ${count === 1 ? 'classroom' : 'classrooms'}`;
const familiesOf = (count: number) => `${count} ${count === 1 ? 'family' : 'families'}`;
const tutorsOf = (count: number) => `${count} ${count === 1 ? 'tutor' : 'tutors'}`;

/** What a team looks after, leaving out families and tutors when it has none. */
export const lookAfterSummary = (team: StaffTeamVM) =>
  [
    classes(team.classrooms.length),
    team.families.length ? familiesOf(team.families.length) : null,
    team.tutors.length ? tutorsOf(team.tutors.length) : null,
  ]
    .filter(Boolean)
    .join(' · ');

/** Confirms archiving a team; `onConfirm` does the work and closes it. */
export function ArchiveTeamDialog({
  team,
  busy,
  onCancel,
  onConfirm,
}: {
  team: StaffTeamVM | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog
      open={team !== null}
      onOpenChange={(next) => !next && !busy && onCancel()}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Archive {team?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Its {classes(team?.classrooms.length ?? 0)} keep their leads and their own
            team, but the team’s members stop looking after them.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              onConfirm();
            }}
          >
            Archive team
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
