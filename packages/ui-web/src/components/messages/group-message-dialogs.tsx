'use client';

import * as React from 'react';
import {
  GROUP_MESSAGE_MAX_PEOPLE,
  type GroupMessageCandidateVM,
  type GroupMessageOptionsVM,
} from '@iconicedu/shared-types';
import { Check, Loader2 } from 'lucide-react';

import { AvatarWithStatus } from '@iconicedu/ui-web/components/shared/avatar-with-status';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@iconicedu/ui-web/ui/alert-dialog';
import { Button } from '@iconicedu/ui-web/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@iconicedu/ui-web/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iconicedu/ui-web/ui/dialog';

/** What the app can do with this conversation's people; each is left out when it can't. */
export interface MessagesGroupControls {
  loadOptions: () => Promise<GroupMessageOptionsVM>;
  /** Starts a group with these people as well, and opens it. */
  addPeople?: (profileIds: string[]) => Promise<void>;
  leave?: () => Promise<void>;
  /** The others in the conversation this group was started from, if the viewer was. */
  startedFrom?: string[] | null;
}

const KIND_LABELS: Record<GroupMessageCandidateVM['kind'], string> = {
  guardian: 'Parent',
  educator: 'Tutor',
  staff: 'Staff',
  child: 'Student',
};

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

function describe(candidate: GroupMessageCandidateVM): string {
  if (candidate.problem) return candidate.problem;
  const kind = KIND_LABELS[candidate.kind];
  return candidate.alsoAdds.length
    ? `${kind} · ${candidate.alsoAdds.join(' and ')} will be added too`
    : kind;
}

/** Chooses who joins. The conversation stays as it is; a new group starts (ADR-028 §6). */
export function AddPeopleDialog({
  open,
  onOpenChange,
  loadOptions,
  addPeople,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  loadOptions: MessagesGroupControls['loadOptions'];
  addPeople: NonNullable<MessagesGroupControls['addPeople']>;
}) {
  const [options, setOptions] = React.useState<GroupMessageOptionsVM | null>(null);
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(new Set());
  const [error, setError] = React.useState<string | null>(null);
  const [isStarting, setIsStarting] = React.useState(false);

  // Loaded on each opening: who can be added follows classes and family links.
  React.useEffect(() => {
    if (!open) return;
    let isCurrent = true;
    setOptions(null);
    setChosen(new Set());
    setError(null);
    loadOptions().then(
      (loaded) => isCurrent && setOptions(loaded),
      (reason: unknown) =>
        isCurrent && setError(messageOf(reason, 'Unable to load people.')),
    );
    return () => {
      isCurrent = false;
    };
  }, [loadOptions, open]);

  const isFull = (options?.members.length ?? 0) + chosen.size >= GROUP_MESSAGE_MAX_PEOPLE;

  const toggle = (profileId: string) => {
    setError(null);
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(profileId)) next.add(profileId);
      return next;
    });
  };

  const start = async () => {
    setIsStarting(true);
    setError(null);
    try {
      await addPeople([...chosen]);
      onOpenChange(false);
    } catch (reason) {
      setError(messageOf(reason, 'Unable to start the group.'));
    } finally {
      setIsStarting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add people</DialogTitle>
          <DialogDescription>
            This starts a new group. The people you add won’t see the messages in this
            conversation.
          </DialogDescription>
        </DialogHeader>
        <Command label="People" className="rounded-lg border">
          <CommandInput placeholder="Search people…" aria-label="Search people" />
          <CommandList className="max-h-72">
            {options ? (
              <CommandEmpty>
                {options.candidates.length
                  ? 'No one found.'
                  : 'There is no one else you can add.'}
              </CommandEmpty>
            ) : error ? null : (
              <p role="status" className="p-4 text-sm text-muted-foreground">
                Loading people…
              </p>
            )}
            <CommandGroup>
              {options?.candidates.map((candidate) => {
                const isChosen = chosen.has(candidate.profileId);
                return (
                  <CommandItem
                    key={candidate.profileId}
                    value={candidate.profileId}
                    keywords={[candidate.name, KIND_LABELS[candidate.kind]]}
                    disabled={
                      isStarting || candidate.problem !== null || (isFull && !isChosen)
                    }
                    onSelect={() => toggle(candidate.profileId)}
                  >
                    <AvatarWithStatus
                      name={candidate.name}
                      avatar={{ source: 'seed', url: null, seed: candidate.profileId }}
                      showStatus={false}
                      sizeClassName="size-7"
                      fallbackClassName="text-xs font-medium"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{candidate.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {describe(candidate)}
                      </span>
                    </span>
                    <Check
                      aria-hidden="true"
                      className={cn('size-4', !isChosen && 'invisible')}
                    />
                    {isChosen ? <span className="sr-only">Chosen</span> : null}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={isStarting}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button disabled={isStarting || !chosen.size} onClick={() => void start()}>
            {isStarting ? <Loader2 className="size-4 animate-spin" /> : null}
            Start group
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LeaveGroupDialog({
  open,
  onOpenChange,
  leave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leave: NonNullable<MessagesGroupControls['leave']>;
}) {
  const [error, setError] = React.useState<string | null>(null);
  const [isLeaving, setIsLeaving] = React.useState(false);

  React.useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const confirm = async () => {
    setIsLeaving(true);
    setError(null);
    try {
      await leave();
      onOpenChange(false);
    } catch (reason) {
      setError(messageOf(reason, 'Unable to leave the group.'));
    } finally {
      setIsLeaving(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave this group?</AlertDialogTitle>
          <AlertDialogDescription>
            You won’t be able to read it any more. The others keep the messages you sent.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isLeaving}>Stay</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={isLeaving}
            onClick={() => void confirm()}
          >
            {isLeaving ? <Loader2 className="size-4 animate-spin" /> : null}
            Leave group
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
