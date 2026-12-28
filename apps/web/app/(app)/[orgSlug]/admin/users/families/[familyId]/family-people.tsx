'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  gradeLabel,
  optionsForCountry,
  parseGradeLevel,
  type AdminFamilyAddPeoplePayload,
  type AdminFamilyDetailVM,
  type AdminFamilyPersonUpdatePayload,
  type AdminFamilyPersonVM,
  type AdminUserRowVM,
  type FamilyPersonRole,
  type FamilyRelation,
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
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  toast,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import {
  AdminField,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { adminFamiliesApi } from '@iconicedu/web/lib/api/admin-families';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/** How a guardian is related to a child, as the family link records it. */
export const FAMILY_RELATION_LABEL: Record<FamilyRelation, string> = {
  guardian: 'Parent',
  legal_guardian: 'Legal guardian',
  caregiver: 'Caregiver',
  relative: 'Relative',
  other: 'Other',
};

const RELATIONS = Object.keys(FAMILY_RELATION_LABEL) as FamilyRelation[];
const GRADES = optionsForCountry('global');
const SEARCH_WAIT_MS = 250;
const NOBODY = 'none';

const api = () => createApiClient(createSupabaseBrowserClient());
const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * Editing a family's people on its page (ADR-042 §8): their details, who is in the
 * family, and how each guardian and child are related. `onChanged` refetches the page.
 */
export function useFamilyPeople(
  orgId: string,
  orgSlug: string,
  family: AdminFamilyDetailVM,
  onChanged: () => void,
) {
  const [editing, setEditing] = React.useState<AdminFamilyPersonVM | null>(null);
  const [adding, setAdding] = React.useState<FamilyPersonRole | null>(null);
  const [removing, setRemoving] = React.useState<AdminFamilyPersonVM | null>(null);
  const [saving, setSaving] = React.useState(false);

  const run = async (work: () => Promise<unknown>, done: string, failed: string) => {
    setSaving(true);
    try {
      await work();
      toast.success(done);
      onChanged();
      return true;
    } catch (error) {
      toast.error(messageOf(error, failed));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const save = async (
    person: AdminFamilyPersonVM,
    edit: AdminFamilyPersonUpdatePayload,
  ) => {
    const ok = await run(
      () =>
        adminFamiliesApi.updatePerson(
          api(),
          orgId,
          family.familyId,
          person.accountId,
          edit,
        ),
      'Details saved.',
      'Could not save the details.',
    );
    if (ok) setEditing(null);
  };
  const add = async (people: AdminFamilyAddPeoplePayload) => {
    const ok = await run(
      () => adminFamiliesApi.addPeople(api(), orgId, family.familyId, people),
      'Added to the family.',
      'Could not add this person.',
    );
    if (ok) setAdding(null);
  };
  const remove = async (person: AdminFamilyPersonVM) => {
    setRemoving(null);
    await run(
      () =>
        adminFamiliesApi.removePerson(api(), orgId, family.familyId, person.accountId),
      `${person.displayName} removed from the family.`,
      'Could not remove this person.',
    );
  };
  const relate = (guardianId: string, childId: string, relation: FamilyRelation | null) =>
    void run(
      () =>
        adminFamiliesApi.setRelation(api(), orgId, family.familyId, {
          guardianId,
          childId,
          relation,
        }),
      'Relationship saved.',
      'Could not save how they are related.',
    );

  const dialogs = (
    <>
      <EditPersonDialog
        key={editing?.accountId ?? 'nobody'}
        person={editing}
        saving={saving}
        onCancel={() => setEditing(null)}
        onSave={save}
      />
      {adding ? (
        <AddPersonDialog
          orgId={orgId}
          orgSlug={orgSlug}
          family={family}
          role={adding}
          saving={saving}
          onCancel={() => setAdding(null)}
          onAdd={add}
        />
      ) : null}
      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {removing?.displayName} from {family.displayName}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {removing?.role === 'child'
                ? 'The guardians in this family will no longer see this child’s classes and messages.'
                : 'They will no longer see this family’s children, classes or bills.'}{' '}
              Their account stays, and you can add them again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removing) void remove(removing);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return {
    saving,
    /** Someone's details to edit, or undefined when the reader may not. */
    detailsOf: (accountId: string) =>
      family.people?.find((person) => person.accountId === accountId),
    onEdit: setEditing,
    onAdd: setAdding,
    onRemove: setRemoving,
    onRelate: relate,
    dialogs,
  };
}

/** One line per guardian of the family: how they are related to this child. */
export function ChildRelations({
  family,
  childId,
  childName,
  disabled,
  onRelate,
}: {
  family: AdminFamilyDetailVM;
  childId: string;
  childName: string;
  disabled: boolean;
  onRelate: (
    guardianId: string,
    childId: string,
    relation: FamilyRelation | null,
  ) => void;
}) {
  return (
    <ul className="flex flex-col gap-1.5 pl-6.5">
      {family.guardians.map((guardian) => {
        const name = guardian.name ?? guardian.label;
        const relation = family.links.find(
          (link) => link.guardianId === guardian.id && link.childId === childId,
        )?.relation;
        return (
          <li key={guardian.id} className="flex items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{name}</span>
            <AdminNativeSelect
              aria-label={`How ${name} is related to ${childName}`}
              className="h-8 w-40 shrink-0 text-sm"
              value={relation ?? NOBODY}
              disabled={disabled}
              onChange={(event) =>
                onRelate(
                  guardian.id,
                  childId,
                  event.target.value === NOBODY
                    ? null
                    : (event.target.value as FamilyRelation),
                )
              }
            >
              {RELATIONS.map((value) => (
                <option key={value} value={value}>
                  {FAMILY_RELATION_LABEL[value]}
                </option>
              ))}
              <option value={NOBODY}>Not linked</option>
            </AdminNativeSelect>
          </li>
        );
      })}
    </ul>
  );
}

type Draft = {
  displayName: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneE164: string;
  gradeLevel: string;
};

const draftOf = (person: AdminFamilyPersonVM | null): Draft => ({
  displayName: person?.displayName ?? '',
  firstName: person?.firstName ?? '',
  lastName: person?.lastName ?? '',
  email: person?.email ?? '',
  phoneE164: person?.phoneE164 ?? '',
  gradeLevel: person?.gradeLevel ?? '',
});

/** Only what changed is sent, so an old value can't undo someone else's edit. */
function changesIn(before: Draft, after: Draft): AdminFamilyPersonUpdatePayload {
  return Object.fromEntries(
    (Object.keys(after) as Array<keyof Draft>)
      .map((key) => [key, after[key].trim()] as const)
      .filter(([key, value]) => value !== before[key])
      .map(([key, value]) => [key, value || null]),
  );
}

function EditPersonDialog({
  person,
  saving,
  onCancel,
  onSave,
}: {
  person: AdminFamilyPersonVM | null;
  saving: boolean;
  onCancel: () => void;
  onSave: (person: AdminFamilyPersonVM, edit: AdminFamilyPersonUpdatePayload) => void;
}) {
  const [draft, setDraft] = React.useState(() => draftOf(person));
  const edit = changesIn(draftOf(person), draft);
  const set = (key: keyof Draft) => (event: { target: { value: string } }) =>
    setDraft((current) => ({ ...current, [key]: event.target.value }));
  const missingEmail = Boolean(person?.signsIn) && !draft.email.trim();
  const ready =
    Object.keys(edit).length > 0 && Boolean(draft.displayName.trim()) && !missingEmail;
  const grade = parseGradeLevel(draft.gradeLevel);

  return (
    <Dialog
      open={person !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (person && ready) onSave(person, edit);
          }}
        >
          <DialogHeader>
            <DialogTitle>Edit {person?.displayName}</DialogTitle>
            <DialogDescription>
              These details show everywhere this person appears in the academy.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField id="person-first-name" label="First name">
              <Input
                id="person-first-name"
                value={draft.firstName}
                maxLength={120}
                onChange={set('firstName')}
              />
            </AdminField>
            <AdminField id="person-last-name" label="Last name">
              <Input
                id="person-last-name"
                value={draft.lastName}
                maxLength={120}
                onChange={set('lastName')}
              />
            </AdminField>
            <AdminField
              id="person-display-name"
              label="Display name"
              required
              className="sm:col-span-2"
            >
              <Input
                id="person-display-name"
                value={draft.displayName}
                maxLength={120}
                onChange={set('displayName')}
              />
            </AdminField>
            <AdminField
              id="person-email"
              label="Email"
              required={person?.signsIn}
              description={person?.signsIn ? 'They sign in with this email.' : undefined}
              className="sm:col-span-2"
            >
              <Input
                id="person-email"
                type="email"
                value={draft.email}
                maxLength={254}
                onChange={set('email')}
              />
            </AdminField>
            <AdminField
              id="person-phone"
              label="Phone"
              description="With the country code, such as +14155550123."
              className={cn(person?.role !== 'child' && 'sm:col-span-2')}
            >
              <Input
                id="person-phone"
                type="tel"
                value={draft.phoneE164}
                maxLength={20}
                onChange={set('phoneE164')}
              />
            </AdminField>
            {person?.role === 'child' ? (
              <AdminField id="person-grade" label="Grade">
                <AdminNativeSelect
                  id="person-grade"
                  value={draft.gradeLevel}
                  onChange={set('gradeLevel')}
                >
                  {person.gradeLevel ? null : <option value="">Not set</option>}
                  {grade && !GRADES.some(({ value }) => value === grade) ? (
                    <option value={grade}>{gradeLabel(grade)}</option>
                  ) : null}
                  {GRADES.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </AdminNativeSelect>
              </AdminField>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const nameOf = (row: AdminUserRowVM) =>
  row.displayName?.trim() ||
  [row.firstName, row.lastName].filter(Boolean).join(' ') ||
  row.email ||
  'Unnamed';

/** Finds a guardian or a child by name or email and picks one. */
function PersonSearch({
  orgId,
  role,
  inFamily,
  value,
  onChange,
}: {
  orgId: string;
  role: FamilyPersonRole;
  inFamily: Set<string>;
  value: string;
  onChange: (accountId: string) => void;
}) {
  const [search, setSearch] = React.useState('');
  const [rows, setRows] = React.useState<AdminUserRowVM[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const inputId = React.useId();

  React.useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      adminFamiliesApi
        .searchPeople(api(), orgId, role, search.trim())
        .then((found) => {
          if (!current) return;
          setFailed(false);
          setRows(found.rows);
        })
        .catch(() => {
          if (current) setFailed(true);
        });
    }, SEARCH_WAIT_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [orgId, role, search]);

  const people = rows?.filter(
    (row) => !inFamily.has(row.id) && row.status !== 'archived',
  );
  return (
    <div className="flex flex-col gap-2">
      <AdminField id={inputId} label={role === 'guardian' ? 'Guardian' : 'Child'}>
        <Input
          id={inputId}
          type="search"
          placeholder="Search by name or email"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            // Never add someone who is no longer in the list on screen.
            onChange('');
          }}
        />
      </AdminField>
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load people. Try searching again.
        </p>
      ) : people === undefined ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : people.length ? (
        <div
          role="radiogroup"
          aria-label={role === 'guardian' ? 'Guardians' : 'Children'}
          className="max-h-48 overflow-y-auto rounded-xl border"
        >
          {people.map((row) => (
            <label
              key={row.id}
              className="flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted"
            >
              <input
                type="radio"
                name={inputId}
                className="size-4 shrink-0 accent-primary"
                checked={value === row.id}
                onChange={() => onChange(row.id)}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{nameOf(row)}</span>
                {row.email ? (
                  <span className="block truncate text-xs text-muted-foreground">
                    {row.email}
                  </span>
                ) : null}
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {role === 'guardian' ? 'No guardians found.' : 'No children found.'}
        </p>
      )}
    </div>
  );
}

function AddPersonDialog({
  orgId,
  orgSlug,
  family,
  role,
  saving,
  onCancel,
  onAdd,
}: {
  orgId: string;
  orgSlug: string;
  family: AdminFamilyDetailVM;
  role: FamilyPersonRole;
  saving: boolean;
  onCancel: () => void;
  onAdd: (people: AdminFamilyAddPeoplePayload) => void;
}) {
  const [picked, setPicked] = React.useState({ guardian: '', child: '' });
  const [relation, setRelation] = React.useState<FamilyRelation>('guardian');
  // The first guardian and child join together: a family is how two people are linked.
  const empty = !family.guardians.length && !family.children.length;
  const roles: FamilyPersonRole[] = empty ? ['guardian', 'child'] : [role];
  const inFamily = new Set(
    [...family.guardians, ...family.children].map((person) => person.id),
  );
  const ready = roles.every((one) => picked[one]);
  const linkedTo =
    role === 'guardian'
      ? 'They will be linked to every child in this family.'
      : 'They will be linked to every guardian in this family.';

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready)
              onAdd({
                ...(picked.guardian ? { guardianId: picked.guardian } : {}),
                ...(picked.child ? { childId: picked.child } : {}),
                relation,
              });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {empty
                ? 'Add a guardian and a child'
                : role === 'guardian'
                  ? 'Add a guardian'
                  : 'Add a child'}
            </DialogTitle>
            <DialogDescription>
              {empty ? 'A family starts with one of each.' : linkedTo} Someone new to the
              academy?{' '}
              <Link className="underline" href={`/${orgSlug}/admin/users`}>
                Invite them from Users
              </Link>{' '}
              first.
            </DialogDescription>
          </DialogHeader>
          {roles.map((one) => (
            <PersonSearch
              key={one}
              orgId={orgId}
              role={one}
              inFamily={inFamily}
              value={picked[one]}
              onChange={(accountId) =>
                setPicked((current) => ({ ...current, [one]: accountId }))
              }
            />
          ))}
          <AdminField
            id="new-person-relation"
            label={
              role === 'child' && !empty
                ? 'How the guardians are related to this child'
                : 'How this guardian is related to the children'
            }
            description="You can change this for each child afterwards."
          >
            <AdminNativeSelect
              id="new-person-relation"
              value={relation}
              onChange={(event) => setRelation(event.target.value as FamilyRelation)}
            >
              {RELATIONS.map((value) => (
                <option key={value} value={value}>
                  {FAMILY_RELATION_LABEL[value]}
                </option>
              ))}
            </AdminNativeSelect>
          </AdminField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || saving}>
              {saving ? 'Adding…' : 'Add'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
