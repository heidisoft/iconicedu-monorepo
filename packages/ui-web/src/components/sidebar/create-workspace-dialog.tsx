'use client';

import * as React from 'react';
import {
  normalizeWorkspaceSlug,
  WORKSPACE_NAME_MAX_LENGTH,
  WORKSPACE_SLUG_MAX_LENGTH,
  workspaceSlugError,
  type CreateWorkspaceInput,
} from '@iconicedu/shared-types';

import { Button } from '@iconicedu/ui-web/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iconicedu/ui-web/ui/dialog';
import { Input } from '@iconicedu/ui-web/ui/input';
import { Label } from '@iconicedu/ui-web/ui/label';

function CreateWorkspaceForm({
  onCreate,
  onCancel,
}: {
  onCreate: (input: CreateWorkspaceInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = React.useState('');
  /** Null while the address still follows the name. */
  const [typedSlug, setTypedSlug] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const id = React.useId();
  const slug = normalizeWorkspaceSlug(typedSlug ?? name);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = name.trim()
      ? workspaceSlugError(slug)
      : 'Enter a name for the workspace.';
    setError(problem);
    if (problem) return;
    setIsSaving(true);
    try {
      // Stays busy on success: the app is already opening the new workspace.
      await onCreate({ name: name.trim(), slug });
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'Unable to create the workspace. Please try again.',
      );
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          value={name}
          maxLength={WORKSPACE_NAME_MAX_LENGTH}
          onChange={(event) => setName(event.target.value)}
          autoComplete="off"
          autoFocus
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-slug`}>Web address</Label>
        <Input
          id={`${id}-slug`}
          value={typedSlug ?? slug}
          maxLength={WORKSPACE_SLUG_MAX_LENGTH}
          onChange={(event) => setTypedSlug(event.target.value)}
          onBlur={() =>
            setTypedSlug((typed) => normalizeWorkspaceSlug(typed ?? '') || null)
          }
          aria-describedby={`${id}-hint`}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
        />
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          Pages will start with /{slug || 'address'}. It can’t be changed later.
        </p>
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSaving}>
          {isSaving ? 'Creating…' : 'Create workspace'}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Creates a workspace. It starts empty, with the person as its owner. */
export function CreateWorkspaceDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (input: CreateWorkspaceInput) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create workspace</DialogTitle>
          <DialogDescription>
            A workspace has its own people, classrooms, billing and settings. It starts
            empty apart from your own details, and you will be its owner.
          </DialogDescription>
        </DialogHeader>
        <CreateWorkspaceForm onCreate={onCreate} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
