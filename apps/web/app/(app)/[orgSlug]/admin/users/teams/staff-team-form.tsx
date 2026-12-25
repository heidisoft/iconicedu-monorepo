'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  Archive,
  Building2,
  FileText,
  ShieldCheck,
  TriangleAlert,
  Users,
} from 'lucide-react';
import {
  ORG_PERMISSION_DETAILS,
  ORG_PERMISSION_SECTIONS,
  STAFF_TEAM_DESCRIPTION_MAX,
  STAFF_TEAM_GRANTABLE_PERMISSION_KEYS,
  STAFF_TEAM_KINDS,
  STAFF_TEAM_KIND_DETAILS,
  STAFF_TEAM_NAME_MAX,
  isOwnerGrantedPermissionKey,
  isStaffTeamKind,
  normalizeStaffTeamPermissions,
  type StaffTeamKind,
  type StaffTeamPermissionKey,
  type StaffCandidateVM,
  type StaffTeamVM,
  type StaffTeamsResponse,
} from '@iconicedu/shared-types';
import { Button, Input, Tabs, TabsContent, Textarea, toast } from '@iconicedu/ui-web';

import {
  ADMIN_EDITOR_TAB_CONTENT_CLASS,
  AdminEditorCard,
  AdminEditorTabList,
  useAdminEditorTab,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormActions,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminPageHeading } from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminEmptyState } from '@iconicedu/web/components/admin/admin-table-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { staffTeamsApi } from '@iconicedu/web/lib/api/staff-teams';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import {
  ArchiveTeamDialog,
  classes,
  errorText,
  teamsHref,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/teams/team-shared';

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: StaffTeamsResponse; candidates: StaffCandidateVM[] };

type Draft = {
  name: string;
  description: string;
  members: string[];
  classrooms: string[];
  families: string[];
  tutors: string[];
  /** Also give the team the classrooms of families and tutors added now (ADR-036 §8). */
  withClassrooms: boolean;
  kind: StaffTeamKind;
  permissions: StaffTeamPermissionKey[];
};

type Choice = { id: string; label: string };

const TEAM_TABS = ['details', 'members', 'looks-after', 'permissions'] as const;

/** The team permissions in the roles screen's sections, leaving out empty ones. */
const PERMISSION_GROUPS = ORG_PERMISSION_SECTIONS.map((section) => ({
  id: section.id,
  label: section.label,
  keys: STAFF_TEAM_GRANTABLE_PERMISSION_KEYS.filter((key) =>
    section.permissions.includes(key),
  ),
})).filter((group) => group.keys.length);

const draftOf = (team: StaffTeamVM | null): Draft => ({
  name: team?.name ?? '',
  description: team?.description ?? '',
  members: team?.members.map((member) => member.profileId) ?? [],
  classrooms: team?.classrooms.map((room) => room.learningSpaceId) ?? [],
  families: team?.families.map((family) => family.familyId) ?? [],
  tutors: team?.tutors.map((tutor) => tutor.profileId) ?? [],
  withClassrooms: true,
  kind: team?.kind ?? 'custom',
  permissions: team?.permissions ?? [],
});

const toggle = (ids: string[], id: string, on: boolean) =>
  on ? [...ids, id] : ids.filter((other) => other !== id);

/**
 * The classrooms the families and tutors added in this draft are in, that the team doesn't
 * have yet. Empty when the reader can't give a team classrooms.
 */
function classroomsBroughtBy(
  draft: Draft,
  team: StaffTeamVM | null,
  data: StaffTeamsResponse,
): string[] {
  if (!data.classroomOptions) return [];
  const offered = new Set(data.classroomOptions.map((room) => room.learningSpaceId));
  const had = {
    families: new Set(team?.families.map((family) => family.familyId) ?? []),
    tutors: new Set(team?.tutors.map((tutor) => tutor.profileId) ?? []),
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

/** What the team already has stays listed even when it is no longer an option. */
function choicesOf<T>(
  options: T[] | null,
  current: T[],
  idOf: (item: T) => string,
  labelOf: (item: T) => string,
): Choice[] {
  const all = [...(options ?? [])];
  for (const item of current) {
    if (!all.some((option) => idOf(option) === idOf(item))) all.push(item);
  }
  return all.map((item) => ({ id: idOf(item), label: labelOf(item) }));
}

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
      <div className="grid max-h-72 gap-2 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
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
 * A staff team's own page (ADR-036): creates one when `teamId` is left out,
 * otherwise edits that team. Families and tutors are looked after, never members.
 */
export function StaffTeamForm({
  orgId,
  orgSlug,
  teamId,
  teamPermissions = false,
}: {
  orgId: string;
  orgSlug: string;
  teamId?: string;
  /** enable-team-permissions: the team's kind and what it may do (ADR-037). */
  teamPermissions?: boolean;
}) {
  const router = useRouter();
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const listHref = teamsHref(orgSlug);
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });
  const [draft, setDraft] = React.useState<Draft>(() => draftOf(null));
  const [tab, changeTab] = useAdminEditorTab(TEAM_TABS, 'details');
  const [busy, setBusy] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [nameMissing, setNameMissing] = React.useState(false);
  const [archiving, setArchiving] = React.useState<StaffTeamVM | null>(null);
  const ids = React.useId();

  React.useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const data = await staffTeamsApi.list(api, orgId);
        const candidates = data.canManage
          ? await staffAssignmentsApi.candidates(api, orgId)
          : [];
        if (!live) return;
        setLoad({ kind: 'ready', data, candidates });
        setDraft(draftOf(data.teams.find((team) => team.id === teamId) ?? null));
      } catch (error) {
        if (live) setLoad({ kind: 'error', message: errorText(error) });
      }
    })();
    return () => {
      live = false;
    };
  }, [api, orgId, teamId]);

  const team =
    load.kind === 'ready' && teamId
      ? (load.data.teams.find((other) => other.id === teamId) ?? null)
      : null;
  const back = { href: listHref, label: 'Teams' };

  if (load.kind !== 'ready') {
    return (
      <>
        <AdminPageHeading back={back} title={teamId ? 'Team' : 'New team'} />
        {load.kind === 'loading' ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading team…
          </p>
        ) : (
          <p role="alert" className="text-sm text-destructive">
            {load.message}
          </p>
        )}
      </>
    );
  }

  const { data, candidates } = load;
  if (teamId && !team) {
    return (
      <>
        <AdminPageHeading back={back} title="Team" />
        <AdminEmptyState
          title="This team isn’t here"
          description="It may have been archived. Go back to Teams to see the ones there are."
        />
      </>
    );
  }
  // Assigning staff changes what a team looks after; managing teams changes the rest
  // (ADR-037 §5).
  const canManage = data.canManage;
  if (!canManage && (!team || !data.canAssign)) {
    return (
      <>
        <AdminPageHeading back={back} title={team?.name ?? 'New team'} />
        <AdminEmptyState
          title={team ? 'You can’t change teams' : 'You can’t make teams'}
          description={
            team
              ? 'Changing teams needs permission to manage teams or to assign staff.'
              : 'Making teams needs permission to manage teams.'
          }
        />
      </>
    );
  }
  const grantable = data.grantablePermissions;
  const mayGive = (key: StaffTeamPermissionKey) => canManage && grantable.includes(key);
  /**
   * A kind fills in its permissions: those the reader may give, keeping any they may not
   * take away.
   */
  const chooseKind = (kind: StaffTeamKind) =>
    setDraft({
      ...draft,
      kind,
      permissions: normalizeStaffTeamPermissions([
        ...STAFF_TEAM_KIND_DETAILS[kind].permissions.filter((key) =>
          grantable.includes(key),
        ),
        ...draft.permissions.filter((key) => !grantable.includes(key)),
      ]),
    });
  const kindLeftOut = STAFF_TEAM_KIND_DETAILS[draft.kind].permissions.filter(
    (key) => !grantable.includes(key),
  );
  const togglePermission = (key: StaffTeamPermissionKey, on: boolean) => {
    const next = on
      ? normalizeStaffTeamPermissions([...draft.permissions, key])
      : // Taking a view away takes the actions that need it, as in roles.
        draft.permissions.filter(
          (other) =>
            other !== key &&
            !(
              key.endsWith('.view') &&
              other.startsWith(key.replace(/\.view$/, '.')) &&
              grantable.includes(other)
            ),
        );
    setDraft({ ...draft, permissions: next });
  };

  const save = async () => {
    if (!draft.name.trim()) {
      setNameMissing(true);
      setFormError('Give the team a name.');
      changeTab('details');
      return;
    }
    setBusy(true);
    setNameMissing(false);
    setFormError(null);
    const payload = {
      orgId,
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      memberProfileIds: draft.members,
      learningSpaceIds: draft.withClassrooms
        ? [...draft.classrooms, ...classroomsBroughtBy(draft, team, data)]
        : draft.classrooms,
      familyIds: draft.families,
      tutorProfileIds: draft.tutors,
      ...(teamPermissions ? { kind: draft.kind, permissions: draft.permissions } : {}),
    };
    try {
      if (team) {
        await staffTeamsApi.update(api, team.id, { ...payload, version: team.version });
      } else {
        await staffTeamsApi.create(api, payload);
      }
      toast.success(team ? 'Team saved' : 'Team created');
      router.push(listHref);
    } catch (error) {
      setFormError(errorText(error));
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!team) return;
    setBusy(true);
    try {
      await staffTeamsApi.archive(api, orgId, team.id);
      toast.success(`${team.name} archived`);
      router.push(listHref);
    } catch (error) {
      toast.error(errorText(error));
      setBusy(false);
    }
  };

  const classroomChoices = choicesOf(
    data.classroomOptions,
    team?.classrooms ?? [],
    (room) => room.learningSpaceId,
    (room) => (room.subject ? `${room.title} · ${room.subject}` : room.title),
  );
  const familyChoices = choicesOf(
    data.familyOptions,
    team?.families ?? [],
    (family) => family.familyId,
    (family) => family.name,
  );
  const tutorChoices = choicesOf(
    data.tutorOptions,
    team?.tutors ?? [],
    (tutor) => tutor.profileId,
    (tutor) => tutor.displayName,
  );
  const brought = classroomsBroughtBy(draft, team, data);
  const removedHomes =
    !!team &&
    (team.families.some((family) => !draft.families.includes(family.familyId)) ||
      team.tutors.some((tutor) => !draft.tutors.includes(tutor.profileId)));
  // Someone already on the team who can no longer be assigned stays listed, so they can be removed.
  const memberChoices = [
    ...candidates.map((person) => ({
      profileId: person.profileId,
      displayName: person.displayName,
      active: true,
    })),
    ...(team?.members ?? []).filter(
      (member) => !candidates.some((person) => person.profileId === member.profileId),
    ),
  ];
  const title = team ? team.name : 'New team';

  return (
    <>
      <AdminPageHeading
        back={back}
        title={title}
        description="Choose who is on the team and what it looks after. Families and tutors are looked after, never members, and gain no access."
        actions={
          team && canManage ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setArchiving(team)}
            >
              <Archive className="size-4" aria-hidden />
              Archive
            </Button>
          ) : undefined
        }
      />

      <form
        noValidate
        aria-label={team ? `Edit ${team.name}` : 'New team'}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="flex min-w-0 flex-col gap-6"
      >
        <Tabs value={tab} onValueChange={changeTab} className="gap-6">
          <AdminEditorTabList
            label="Team sections"
            groups={[
              [
                { id: 'details', label: 'Details', icon: FileText, invalid: nameMissing },
                {
                  id: 'members',
                  label: `Members (${draft.members.length})`,
                  icon: Users,
                },
                { id: 'looks-after', label: 'Looks after', icon: Building2 },
                ...(teamPermissions
                  ? [{ id: 'permissions', label: 'What it may do', icon: ShieldCheck }]
                  : []),
              ],
            ]}
          />

          <TabsContent
            value="details"
            forceMount
            className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
          >
            <AdminEditorCard>
              <AdminFieldGroup>
                <AdminField id={`${ids}-name`} label="Name" required>
                  <Input
                    id={`${ids}-name`}
                    disabled={!canManage}
                    value={draft.name}
                    maxLength={STAFF_TEAM_NAME_MAX}
                    aria-invalid={nameMissing || undefined}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    placeholder="Maths support"
                  />
                </AdminField>
                <AdminField id={`${ids}-description`} label="Description">
                  <Textarea
                    id={`${ids}-description`}
                    disabled={!canManage}
                    value={draft.description}
                    maxLength={STAFF_TEAM_DESCRIPTION_MAX}
                    rows={3}
                    onChange={(event) =>
                      setDraft({ ...draft, description: event.target.value })
                    }
                  />
                </AdminField>
              </AdminFieldGroup>
            </AdminEditorCard>
          </TabsContent>

          <TabsContent
            value="members"
            forceMount
            className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
          >
            <AdminEditorCard
              title="Members"
              description={
                canManage
                  ? 'Staff on the team see what it looks after in their lists and hear about it after the lead.'
                  : 'Changing who is on the team needs permission to manage teams.'
              }
            >
              {memberChoices.length ? (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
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
                          disabled={!canManage}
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
            </AdminEditorCard>
          </TabsContent>

          <TabsContent
            value="looks-after"
            forceMount
            className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
          >
            {data.classroomOptions ? (
              <AdminEditorCard
                title="Classrooms"
                description="Each classroom keeps its own lead; the team's members are also its team."
              >
                <ChoiceList
                  legend="Classrooms"
                  findLabel="Find a classroom"
                  idPrefix={`${ids}-room`}
                  options={classroomChoices}
                  selected={draft.classrooms}
                  onChange={(next) => setDraft({ ...draft, classrooms: next })}
                  noneText="No classrooms yet."
                />
              </AdminEditorCard>
            ) : null}
            {data.familyOptions || data.tutorOptions ? (
              <AdminEditorCard
                title="Families and tutors"
                description="The team is their home team: new bookings bring their classrooms to it."
              >
                <div className="flex flex-col gap-4">
                  {data.familyOptions ? (
                    <ChoiceList
                      legend="Families"
                      findLabel="Find a family"
                      idPrefix={`${ids}-family`}
                      options={familyChoices}
                      selected={draft.families}
                      onChange={(next) => setDraft({ ...draft, families: next })}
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
                      onChange={(next) => setDraft({ ...draft, tutors: next })}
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
                      Removing a family or tutor keeps their classrooms on the team.
                      Untick them under Classrooms if the team shouldn’t look after them.
                    </p>
                  ) : null}
                </div>
              </AdminEditorCard>
            ) : null}
          </TabsContent>

          {teamPermissions ? (
            <TabsContent
              value="permissions"
              forceMount
              className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
            >
              <AdminEditorCard
                title="What it may do"
                description="What the team’s members may do on the classrooms, families and tutors it looks after, on top of their own role. Saved now, these don’t give access yet: each area starts using them as it is switched over."
              >
                <div className="flex flex-col gap-5">
                  <AdminField
                    id={`${ids}-kind`}
                    label="Kind"
                    description={STAFF_TEAM_KIND_DETAILS[draft.kind].description}
                  >
                    <AdminNativeSelect
                      id={`${ids}-kind`}
                      className="sm:max-w-xs"
                      value={draft.kind}
                      disabled={!canManage}
                      onChange={(event) => {
                        if (isStaffTeamKind(event.target.value)) {
                          chooseKind(event.target.value);
                        }
                      }}
                    >
                      {STAFF_TEAM_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {STAFF_TEAM_KIND_DETAILS[kind].label}
                        </option>
                      ))}
                    </AdminNativeSelect>
                  </AdminField>
                  {canManage && kindLeftOut.length ? (
                    <p className="text-sm text-muted-foreground">
                      Left out, as you don’t hold{' '}
                      {kindLeftOut.length === 1 ? 'it' : 'them'}:{' '}
                      {kindLeftOut
                        .map((key) => ORG_PERMISSION_DETAILS[key].label)
                        .join(', ')}
                      .
                    </p>
                  ) : null}
                  {PERMISSION_GROUPS.map((group) => (
                    <fieldset key={group.id} className="space-y-2">
                      <legend className="text-sm font-medium">{group.label}</legend>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {group.keys.map((key) => {
                          const id = `${ids}-permission-${key}`;
                          const why =
                            canManage && !mayGive(key)
                              ? isOwnerGrantedPermissionKey(key)
                                ? 'Only owners can give this.'
                                : 'You don’t hold this, so you can’t give or take it away.'
                              : undefined;
                          return (
                            <AdminToggleField
                              key={key}
                              id={id}
                              label={ORG_PERMISSION_DETAILS[key].label}
                              description={why}
                            >
                              <AdminNativeCheckbox
                                id={id}
                                checked={draft.permissions.includes(key)}
                                disabled={!mayGive(key)}
                                onChange={(event) =>
                                  togglePermission(key, event.target.checked)
                                }
                              />
                            </AdminToggleField>
                          );
                        })}
                      </div>
                    </fieldset>
                  ))}
                  <p className="text-sm text-muted-foreground">
                    Adding people to a team, or giving it more to look after, needs every
                    permission it gives.
                  </p>
                </div>
              </AdminEditorCard>
            </TabsContent>
          ) : null}
        </Tabs>

        <AdminFormStatus error={formError} />
        <AdminFormActions divider>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => router.push(listHref)}
          >
            Cancel
          </Button>
          <AdminSubmitButton pending={busy} pendingLabel={team ? 'Saving…' : 'Creating…'}>
            {team ? 'Save team' : 'Create team'}
          </AdminSubmitButton>
        </AdminFormActions>
      </form>

      <ArchiveTeamDialog
        team={archiving}
        busy={busy}
        onCancel={() => setArchiving(null)}
        onConfirm={() => void archive()}
      />
    </>
  );
}
