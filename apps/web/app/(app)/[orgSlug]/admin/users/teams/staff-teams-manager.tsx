'use client';

import * as React from 'react';
import { Plus, TriangleAlert, Users } from 'lucide-react';
import {
  STAFF_TEAM_DESCRIPTION_MAX,
  STAFF_TEAM_NAME_MAX,
  type StaffCandidateVM,
  type StaffTeamClassroomVM,
  type StaffTeamVM,
  type StaffTeamsResponse,
} from '@iconicedu/shared-types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
  toast,
} from '@iconicedu/ui-web';

import { AdminEditorCard } from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { staffTeamsApi } from '@iconicedu/web/lib/api/staff-teams';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: StaffTeamsResponse; candidates: StaffCandidateVM[] };

type Draft = {
  team: StaffTeamVM | null;
  name: string;
  description: string;
  members: string[];
  classrooms: string[];
};

const errorText = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : 'Something went wrong. Try again.';

const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
const classes = (count: number) => `${count} ${count === 1 ? 'classroom' : 'classrooms'}`;

const toggle = (ids: string[], id: string, on: boolean) =>
  on ? [...ids, id] : ids.filter((other) => other !== id);

/**
 * Staff teams (ADR-036): named groups of staff that look after classrooms. A
 * classroom keeps its own lead; everyone on its teams is also its team.
 */
export function StaffTeamsManager({ orgId }: { orgId: string }) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [archiving, setArchiving] = React.useState<StaffTeamVM | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [classroomFilter, setClassroomFilter] = React.useState('');
  const ids = React.useId();

  const refresh = React.useCallback(
    async (isCurrent: () => boolean = () => true) => {
      try {
        const data = await staffTeamsApi.list(api, orgId);
        const candidates = data.canManage
          ? await staffAssignmentsApi.candidates(api, orgId)
          : [];
        if (isCurrent()) setLoad({ kind: 'ready', data, candidates });
      } catch (error) {
        if (isCurrent()) setLoad({ kind: 'error', message: errorText(error) });
      }
    },
    [api, orgId],
  );

  React.useEffect(() => {
    let live = true;
    void refresh(() => live);
    return () => {
      live = false;
    };
  }, [refresh]);

  const open = (team: StaffTeamVM | null) => {
    setFormError(null);
    setClassroomFilter('');
    setDraft({
      team,
      name: team?.name ?? '',
      description: team?.description ?? '',
      members: team?.members.map((member) => member.profileId) ?? [],
      classrooms: team?.classrooms.map((room) => room.learningSpaceId) ?? [],
    });
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    if (!draft.name.trim()) {
      setFormError('Give the team a name.');
      return;
    }
    setBusy(true);
    setFormError(null);
    const payload = {
      orgId,
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      memberProfileIds: draft.members,
      learningSpaceIds: draft.classrooms,
    };
    try {
      if (draft.team) {
        await staffTeamsApi.update(api, draft.team.id, {
          ...payload,
          version: draft.team.version,
        });
      } else {
        await staffTeamsApi.create(api, payload);
      }
      toast.success(draft.team ? 'Team saved' : 'Team created');
      setDraft(null);
      await refresh();
    } catch (error) {
      setFormError(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!archiving) return;
    setBusy(true);
    try {
      await staffTeamsApi.archive(api, orgId, archiving.id);
      toast.success(`${archiving.name} archived`);
      setArchiving(null);
      await refresh();
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  if (load.kind === 'loading') {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading teams…
      </p>
    );
  }
  if (load.kind === 'error') {
    return (
      <p role="alert" className="text-sm text-destructive">
        {load.message}
      </p>
    );
  }

  const { data, candidates } = load;
  const options: StaffTeamClassroomVM[] = data.classroomOptions ?? [];
  const filter = classroomFilter.trim().toLowerCase();
  const shownClassrooms = filter
    ? options.filter((room) =>
        `${room.title} ${room.subject ?? ''}`.toLowerCase().includes(filter),
      )
    : options;
  // Someone already on the team who can no longer be assigned stays listed, so they can be removed.
  const memberChoices = draft
    ? [
        ...candidates.map((person) => ({
          profileId: person.profileId,
          displayName: person.displayName,
          active: true,
        })),
        ...(draft.team?.members ?? []).filter(
          (member) => !candidates.some((person) => person.profileId === member.profileId),
        ),
      ]
    : [];

  return (
    <div className="space-y-4">
      <AdminEditorCard
        title="Teams"
        description="A team is a group of staff who look after classrooms together. Each classroom keeps its own lead; everyone on its teams is also its team, so they see it in their lists and hear about it after the lead. Being on a team gives no extra access."
        actions={
          data.canManage ? (
            <Button size="sm" onClick={() => open(null)}>
              <Plus className="size-4" aria-hidden />
              New team
            </Button>
          ) : undefined
        }
      >
        {data.teams.length ? (
          <ul className="divide-y" aria-label="Staff teams">
            {data.teams.map((team) => (
              <li
                key={team.id}
                className="flex flex-wrap items-start justify-between gap-3 py-4 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">{team.name}</p>
                  {team.description ? (
                    <p className="text-sm text-muted-foreground">{team.description}</p>
                  ) : null}
                  <p className="text-sm text-muted-foreground">
                    {people(team.members.length)} · {classes(team.classrooms.length)}
                  </p>
                  {team.members.length ? (
                    <ul
                      className="flex flex-wrap gap-1.5"
                      aria-label={`${team.name} members`}
                    >
                      {team.members.map((member) => (
                        <li key={member.profileId}>
                          <Badge variant={member.active ? 'secondary' : 'outline'}>
                            {member.displayName}
                            {member.active ? null : ' (can’t act)'}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {team.classrooms.length ? (
                    <p className="text-xs text-muted-foreground">
                      {team.classrooms.map((room) => room.title).join(', ')}
                    </p>
                  ) : null}
                </div>
                {data.canManage ? (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => open(team)}>
                      Edit
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setArchiving(team)}>
                      Archive
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-xl border border-dashed px-6 py-10 text-center">
            <Users className="mx-auto mb-2 size-5 text-muted-foreground" aria-hidden />
            <p className="text-sm text-muted-foreground">
              No teams yet.
              {data.canManage
                ? ' Create one and give it the classrooms it looks after.'
                : ''}
            </p>
          </div>
        )}
      </AdminEditorCard>

      {draft ? (
        <Dialog open onOpenChange={(next) => !next && !busy && setDraft(null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <form
              onSubmit={(event) => void save(event)}
              className="space-y-4"
              aria-label={draft.team ? `Edit ${draft.team.name}` : 'New team'}
            >
              <DialogHeader>
                <DialogTitle>
                  {draft.team ? `Edit ${draft.team.name}` : 'New team'}
                </DialogTitle>
                <DialogDescription>
                  Choose who is on the team and the classrooms it looks after.
                </DialogDescription>
              </DialogHeader>
              <AdminFieldGroup>
                <AdminField id={`${ids}-name`} label="Name" required>
                  <Input
                    id={`${ids}-name`}
                    value={draft.name}
                    maxLength={STAFF_TEAM_NAME_MAX}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    placeholder="Maths support"
                  />
                </AdminField>
                <AdminField id={`${ids}-description`} label="Description">
                  <Textarea
                    id={`${ids}-description`}
                    value={draft.description}
                    maxLength={STAFF_TEAM_DESCRIPTION_MAX}
                    rows={2}
                    onChange={(event) =>
                      setDraft({ ...draft, description: event.target.value })
                    }
                  />
                </AdminField>
              </AdminFieldGroup>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">
                  Members ({draft.members.length})
                </legend>
                {memberChoices.length ? (
                  <div className="grid max-h-56 gap-2 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
                    {memberChoices.map((person) => {
                      const id = `${ids}-member-${person.profileId}`;
                      return (
                        <AdminToggleField
                          key={person.profileId}
                          id={id}
                          label={
                            person.active ? (
                              person.displayName
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                {person.displayName}
                                <TriangleAlert
                                  className="size-3.5 text-warning"
                                  aria-label="can’t act now"
                                />
                              </span>
                            )
                          }
                        >
                          <AdminNativeCheckbox
                            id={id}
                            checked={draft.members.includes(person.profileId)}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                members: toggle(
                                  draft.members,
                                  person.profileId,
                                  event.target.checked,
                                ),
                              })
                            }
                          />
                        </AdminToggleField>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Nobody can be on a team yet: give someone the Owner, Admin or Staff
                    role.
                  </p>
                )}
              </fieldset>

              {data.classroomOptions ? (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">
                    Classrooms ({draft.classrooms.length})
                  </legend>
                  <Input
                    aria-label="Find a classroom"
                    placeholder="Find a classroom"
                    value={classroomFilter}
                    onChange={(event) => setClassroomFilter(event.target.value)}
                  />
                  <div className="grid max-h-64 gap-2 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
                    {shownClassrooms.length ? (
                      shownClassrooms.map((room) => {
                        const id = `${ids}-room-${room.learningSpaceId}`;
                        return (
                          <AdminToggleField
                            key={room.learningSpaceId}
                            id={id}
                            label={
                              room.subject
                                ? `${room.title} · ${room.subject}`
                                : room.title
                            }
                          >
                            <AdminNativeCheckbox
                              id={id}
                              checked={draft.classrooms.includes(room.learningSpaceId)}
                              onChange={(event) =>
                                setDraft({
                                  ...draft,
                                  classrooms: toggle(
                                    draft.classrooms,
                                    room.learningSpaceId,
                                    event.target.checked,
                                  ),
                                })
                              }
                            />
                          </AdminToggleField>
                        );
                      })
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        {options.length ? 'No classroom matches.' : 'No classrooms yet.'}
                      </p>
                    )}
                  </div>
                </fieldset>
              ) : null}

              <AdminFormStatus error={formError} />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setDraft(null)}
                >
                  Cancel
                </Button>
                <AdminSubmitButton pending={busy} pendingLabel="Saving…">
                  {draft.team ? 'Save team' : 'Create team'}
                </AdminSubmitButton>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      <AlertDialog
        open={archiving !== null}
        onOpenChange={(next) => !next && !busy && setArchiving(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {archiving?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its {classes(archiving?.classrooms.length ?? 0)} keep their leads and their
              own team, but the team’s members stop looking after them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                void archive();
              }}
            >
              Archive team
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
