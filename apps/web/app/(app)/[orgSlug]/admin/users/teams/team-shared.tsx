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

import { classes } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/team-format';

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
