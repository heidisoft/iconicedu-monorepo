'use client';

import * as React from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  toast,
} from '@iconicedu/ui-web';

import type { AdminFamilyRow } from '@iconicedu/web/lib/admin/families';
import { adminFamiliesApi } from '@iconicedu/web/lib/api/admin-families';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/** The longest family name the API accepts. */
export const FAMILY_NAME_MAX = 80;

function api() {
  return createApiClient(createSupabaseBrowserClient());
}

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * A family's life cycle actions (ADR-040 §1): rename, archive and restore. Rename and
 * archive ask first; restore runs at once. `onChanged` refetches the list.
 */
export function useFamilyActions(orgId: string, onChanged: () => void) {
  const [renaming, setRenaming] = React.useState<AdminFamilyRow | null>(null);
  const [archiving, setArchiving] = React.useState<AdminFamilyRow | null>(null);
  const [pendingFamilyId, setPendingFamilyId] = React.useState<string | null>(null);

  const run = async (
    family: AdminFamilyRow,
    work: () => Promise<unknown>,
    done: string,
    failed: string,
  ) => {
    setPendingFamilyId(family.familyId);
    try {
      await work();
      toast.success(done);
      onChanged();
      return true;
    } catch (error) {
      toast.error(messageOf(error, failed));
      return false;
    } finally {
      setPendingFamilyId(null);
    }
  };

  const rename = async (family: AdminFamilyRow, displayName: string) => {
    const ok = await run(
      family,
      () => adminFamiliesApi.rename(api(), orgId, family.familyId, displayName),
      'Family renamed.',
      'Could not rename the family.',
    );
    if (ok) setRenaming(null);
  };
  const archive = async (family: AdminFamilyRow) => {
    setArchiving(null);
    await run(
      family,
      () => adminFamiliesApi.archive(api(), orgId, family.familyId),
      `${family.displayName} archived.`,
      'Could not archive the family.',
    );
  };
  const restore = (family: AdminFamilyRow) =>
    run(
      family,
      () => adminFamiliesApi.restore(api(), orgId, family.familyId),
      `${family.displayName} restored.`,
      'Could not restore the family.',
    );

  const dialogs = (
    <>
      <RenameFamilyDialog
        family={renaming}
        saving={renaming !== null && pendingFamilyId === renaming.familyId}
        onCancel={() => setRenaming(null)}
        onSave={rename}
      />
      <AlertDialog
        open={archiving !== null}
        onOpenChange={(open) => {
          if (!open) setArchiving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {archiving?.displayName}?</AlertDialogTitle>
            <AlertDialogDescription>
              The family moves to Archived. Its people, their accounts and its billing
              history stay as they are, and you can restore it at any time. A family with
              classes booked or a bill unpaid can’t be archived.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (archiving) void archive(archiving);
              }}
            >
              Archive
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return {
    pendingFamilyId,
    onRename: setRenaming,
    onArchive: setArchiving,
    onRestore: (family: AdminFamilyRow) => void restore(family),
    dialogs,
  };
}

export function RenameFamilyDialog({
  family,
  saving,
  onCancel,
  onSave,
}: {
  family: AdminFamilyRow | null;
  saving: boolean;
  onCancel: () => void;
  onSave: (family: AdminFamilyRow, displayName: string) => void;
}) {
  const [name, setName] = React.useState('');
  React.useEffect(() => {
    if (family) setName(family.displayName);
  }, [family]);
  const trimmed = name.replace(/\s+/g, ' ').trim();
  const unchanged = trimmed === family?.displayName;

  return (
    <Dialog
      open={family !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (family && trimmed && !unchanged) onSave(family, trimmed);
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename family</DialogTitle>
            <DialogDescription>
              The name the family has across admin, in lists, reports and history.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="family-name">Name</Label>
            <Input
              id="family-name"
              value={name}
              maxLength={FAMILY_NAME_MAX}
              onChange={(event) => setName(event.target.value)}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={!trimmed || unchanged || saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
