'use client';

import * as React from 'react';
import { Plus, TriangleAlert, Users } from 'lucide-react';
import {
  STAFF_TEAM_DESCRIPTION_MAX,
  STAFF_TEAM_NAME_MAX,
  SUPPORT_CATEGORY_DETAILS,
  type StaffCandidateVM,
  type StaffTeamVM,
  type StaffTeamsResponse,
  type SupportCategoryRouteVM,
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
  AdminNativeSelect,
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
  families: string[];
  tutors: string[];
  /** Also give the team the classrooms of families and tutors added now (ADR-036 §8). */
  withClassrooms: boolean;
};

type Choice = { id: string; label: string };

/**
 * The classrooms the families and tutors added in this draft are in, that the team doesn't
 * have yet. Empty when the reader can't give a team classrooms.
 */
function classroomsBroughtBy(draft: Draft, data: StaffTeamsResponse): string[] {
  if (!data.classroomOptions) return [];
  const offered = new Set(data.classroomOptions.map((room) => room.learningSpaceId));
  const had = {
    families: new Set(draft.team?.families.map((family) => family.familyId) ?? []),
    tutors: new Set(draft.team?.tutors.map((tutor) => tutor.profileId) ?? []),
  };
  const brought = new Set<string>();
  for (const family of data.familyOptions ?? []) {
    if (draft.families.includes(family.familyId) && !had.families.has(family.familyId)) {
      family.classroomIds.forEach((id) => brought.add(id));
    }
  }
  for (const tutor of data.tutorOptions ?? []) {
    if (draft.tutors.includes(tutor.profileId) && !had.tutors.has(tutor.profileId)) {
      tutor.classroomIds.forEach((id) => brought.add(id));
    }
  }
  return [...brought].filter((id) => offered.has(id) && !draft.classrooms.includes(id));
}

const errorText = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : 'Something went wrong. Try again.';

const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
const classes = (count: number) => `${count} ${count === 1 ? 'classroom' : 'classrooms'}`;
const familiesOf = (count: number) => `${count} ${count === 1 ? 'family' : 'families'}`;
const tutorsOf = (count: number) => `${count} ${count === 1 ? 'tutor' : 'tutors'}`;

/** What a team looks after, leaving out families and tutors when it has none. */
const summaryOf = (team: StaffTeamVM) =>
  [
    people(team.members.length),
    classes(team.classrooms.length),
    team.families.length ? familiesOf(team.families.length) : null,
    team.tutors.length ? tutorsOf(team.tutors.length) : null,
  ]
    .filter(Boolean)
    .join(' · ');

/** A list of checkboxes with a search box, for classrooms, families and tutors. */
function ChoiceList({
  legend,
  findLabel,
  idPrefix,
  options,
  selected,
  onChange,
  noneText,
}: {
  legend: string;
  findLabel: string;
  idPrefix: string;
  options: Choice[];
  selected: string[];
  onChange: (next: string[]) => void;
  noneText: string;
}) {
  const [filter, setFilter] = React.useState('');
  const query = filter.trim().toLowerCase();
  const shown = query
    ? options.filter((option) => option.label.toLowerCase().includes(query))
    : options;
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">
        {legend} ({selected.length})
      </legend>
      <Input
        aria-label={findLabel}
        placeholder={findLabel}
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      <div className="grid max-h-64 gap-2 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
        {shown.length ? (
          shown.map((option) => {
            const id = `${idPrefix}-${option.id}`;
            return (
              <AdminToggleField key={option.id} id={id} label={option.label}>
                <AdminNativeCheckbox
                  id={id}
                  checked={selected.includes(option.id)}
                  onChange={(event) =>
                    onChange(toggle(selected, option.id, event.target.checked))
                  }
                />
              </AdminToggleField>
            );
          })
        ) : (
          <p className="text-sm text-muted-foreground">
            {options.length ? 'Nothing matches.' : noneText}
          </p>
        )}
      </div>
    </fieldset>
  );
}

/**
 * Which team answers each kind of support question (ADR-036 §9). Without one, a
 * question goes to the family's own staff, or a tutor's home team.
 */
function SupportRouting({
  orgId,
  data,
  onSaved,
}: {
  orgId: string;
  data: StaffTeamsResponse;
  onSaved: () => Promise<void>;
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [routes, setRoutes] = React.useState<SupportCategoryRouteVM[]>(data.routing);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const ids = React.useId();
  React.useEffect(() => setRoutes(data.routing), [data.routing]);
  const changed = routes.some(
    (route, index) => route.teamId !== (data.routing[index]?.teamId ?? null),
  );
  const teamName = (teamId: string | null) =>
    data.teams.find((team) => team.id === teamId)?.name ?? 'Their own staff';

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await staffTeamsApi.saveRouting(api, { orgId, routes });
      toast.success('Support routing saved');
      await onSaved();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminEditorCard
      title="Support routing"
      description="Send a kind of support question to a specialist team, such as payments to a billing team. Its members who answer support follow the question and nobody is picked as owner; whoever owned it until then follows it too. Confidential questions always go to the people trusted with them."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {routes.map((route, index) => {
          const id = `${ids}-${route.category}`;
          const label = SUPPORT_CATEGORY_DETAILS[route.category].label;
          return (
            <div key={route.category} className="space-y-1">
              {data.canManage ? (
                <>
                  <label htmlFor={id} className="text-sm font-medium">
                    {label}
                  </label>
                  <AdminNativeSelect
                    id={id}
                    value={route.teamId ?? ''}
                    disabled={busy}
                    onChange={(event) =>
                      setRoutes(
                        routes.map((other, at) =>
                          at === index
                            ? { ...other, teamId: event.target.value || null }
                            : other,
                        ),
                      )
                    }
                  >
                    <option value="">Their own staff</option>
                    {data.teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </AdminNativeSelect>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium">{label}</p>
                  <p className="text-sm text-muted-foreground">
                    {teamName(route.teamId)}
                  </p>
                </>
              )}
            </div>
          );
        })}
      </div>
      {data.canManage ? (
        <div className="mt-4 flex items-center justify-end gap-3">
          <AdminFormStatus error={error} />
          <Button size="sm" disabled={!changed || busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save routing'}
          </Button>
        </div>
      ) : null}
    </AdminEditorCard>
  );
}

const toggle = (ids: string[], id: string, on: boolean) =>
  on ? [...ids, id] : ids.filter((other) => other !== id);

/**
 * Staff teams (ADR-036): named groups of staff that look after classrooms,
 * families and tutors. A classroom or family keeps its own lead; everyone on its
 * teams is also its team. Support categories can go to a team.
 */
export function StaffTeamsManager({ orgId }: { orgId: string }) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [archiving, setArchiving] = React.useState<StaffTeamVM | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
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
    setDraft({
      team,
      name: team?.name ?? '',
      description: team?.description ?? '',
      members: team?.members.map((member) => member.profileId) ?? [],
      classrooms: team?.classrooms.map((room) => room.learningSpaceId) ?? [],
      families: team?.families.map((family) => family.familyId) ?? [],
      tutors: team?.tutors.map((tutor) => tutor.profileId) ?? [],
      withClassrooms: true,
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
      learningSpaceIds:
        draft.withClassrooms && load.kind === 'ready'
          ? [...draft.classrooms, ...classroomsBroughtBy(draft, load.data)]
          : draft.classrooms,
      familyIds: draft.families,
      tutorProfileIds: draft.tutors,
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
  // What the team already has stays listed even when it is no longer an option.
  const choicesOf = <T,>(
    options: T[] | null,
    current: T[],
    idOf: (item: T) => string,
    labelOf: (item: T) => string,
  ): Choice[] => {
    const all = [...(options ?? [])];
    for (const item of current) {
      if (!all.some((option) => idOf(option) === idOf(item))) all.push(item);
    }
    return all.map((item) => ({ id: idOf(item), label: labelOf(item) }));
  };
  const classroomChoices = choicesOf(
    data.classroomOptions,
    draft?.team?.classrooms ?? [],
    (room) => room.learningSpaceId,
    (room) => (room.subject ? `${room.title} · ${room.subject}` : room.title),
  );
  const familyChoices = choicesOf(
    data.familyOptions,
    draft?.team?.families ?? [],
    (family) => family.familyId,
    (family) => family.name,
  );
  const brought = draft ? classroomsBroughtBy(draft, data) : [];
  const removedHomes =
    !!draft?.team &&
    (draft.team.families.some((family) => !draft.families.includes(family.familyId)) ||
      draft.team.tutors.some((tutor) => !draft.tutors.includes(tutor.profileId)));
  const tutorChoices = choicesOf(
    data.tutorOptions,
    draft?.team?.tutors ?? [],
    (tutor) => tutor.profileId,
    (tutor) => tutor.displayName,
  );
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
        description="A team is a group of staff who look after classrooms, families and tutors together. Each classroom and family keeps its own lead; everyone on its teams is also its team, so they see it in their lists and hear about it after the lead. A booking adds its classroom to the family’s and the tutor’s teams. Being on a team gives no extra access."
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
                  <p className="text-sm text-muted-foreground">{summaryOf(team)}</p>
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
                  {team.families.length || team.tutors.length ? (
                    <p className="text-xs text-muted-foreground">
                      Looks after{' '}
                      {[
                        ...team.families.map((family) => family.name),
                        ...team.tutors.map((tutor) => tutor.displayName),
                      ].join(', ')}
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
                ? ' Create one and give it the classrooms, families and tutors it looks after.'
                : ''}
            </p>
          </div>
        )}
      </AdminEditorCard>

      <SupportRouting orgId={orgId} data={data} onSaved={() => refresh()} />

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
                  Choose who is on the team and what it looks after. Families and tutors
                  are looked after, never members, and gain no access.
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
                <ChoiceList
                  legend="Classrooms"
                  findLabel="Find a classroom"
                  idPrefix={`${ids}-room`}
                  options={classroomChoices}
                  selected={draft.classrooms}
                  onChange={(classrooms) => setDraft({ ...draft, classrooms })}
                  noneText="No classrooms yet."
                />
              ) : null}
              {data.familyOptions ? (
                <ChoiceList
                  legend="Families"
                  findLabel="Find a family"
                  idPrefix={`${ids}-family`}
                  options={familyChoices}
                  selected={draft.families}
                  onChange={(families) => setDraft({ ...draft, families })}
                  noneText="No families yet."
                />
              ) : null}
              {data.tutorOptions ? (
                <ChoiceList
                  legend="Tutors"
                  findLabel="Find a tutor"
                  idPrefix={`${ids}-tutor`}
                  options={tutorChoices}
                  selected={draft.tutors}
                  onChange={(tutors) => setDraft({ ...draft, tutors })}
                  noneText="No tutors yet."
                />
              ) : null}

              {brought.length ? (
                <AdminToggleField
                  id={`${ids}-with-classrooms`}
                  label={`Also look after their ${classes(brought.length)}`}
                  description="The classrooms the families and tutors you added are in now. New bookings join the team either way."
                >
                  <AdminNativeCheckbox
                    id={`${ids}-with-classrooms`}
                    checked={draft.withClassrooms}
                    onChange={(event) =>
                      setDraft({ ...draft, withClassrooms: event.target.checked })
                    }
                  />
                </AdminToggleField>
              ) : null}
              {removedHomes ? (
                <p className="text-sm text-muted-foreground">
                  Removing a family or tutor keeps their classrooms on the team. Untick
                  them under Classrooms if the team shouldn’t look after them.
                </p>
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
