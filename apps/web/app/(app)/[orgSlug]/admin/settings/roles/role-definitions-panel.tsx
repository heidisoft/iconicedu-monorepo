'use client';

import * as React from 'react';
import {
  BUILTIN_ROLE_PERMISSIONS,
  CUSTOM_ROLE_PERMISSION_KEYS,
  ORG_PERMISSION_DETAILS,
  ORG_PERMISSION_KEYS,
  ORG_ROLE_DETAILS,
  normalizeCustomRolePermissions,
  type CustomRolePermissionKey,
  type OrgPermissionKey,
  type OrgCustomRoleInput,
  type OrgCustomRoleVM,
  type RoleKey,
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
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  FieldLegend,
  FieldSet,
  DropdownMenuItem,
} from '@iconicedu/ui-web';
import {
  AdminField,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { Check, Loader2, Lock, Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { permissionLabel, roleLabel } from './role-labels';

/** Built-in roles with fixed permissions, shown read-only beside the custom roles. */
const BUILT_IN_COLUMNS: RoleKey[] = ['owner', 'admin', 'staff'];

/** Roles that never reach the admin area, listed under the grid instead of in it. */
const NON_ADMIN_ROLES: RoleKey[] = ['educator', 'guardian', 'child'];

/** Where a new custom role's switches start. */
export type CustomRoleStart = 'blank' | 'staff' | 'admin';

const START_OPTIONS: Array<{ value: CustomRoleStart; label: string }> = [
  { value: 'blank', label: 'Nothing' },
  { value: 'staff', label: 'Staff' },
  { value: 'admin', label: 'Admin' },
];

/** The permissions a custom role may hold, copied from a built-in role. */
export function startingPermissions(start: CustomRoleStart): CustomRolePermissionKey[] {
  if (start === 'blank') return [];
  return normalizeCustomRolePermissions(BUILTIN_ROLE_PERMISSIONS[start]);
}

function isCustomKey(
  permission: OrgPermissionKey,
): permission is CustomRolePermissionKey {
  return (CUSTOM_ROLE_PERMISSION_KEYS as readonly string[]).includes(permission);
}

export type SaveCustomRole = (
  input: OrgCustomRoleInput,
  roleId?: string,
  options?: { successMessage?: string },
) => Promise<boolean>;

/**
 * One grid of permissions by role. Owner, Admin and Staff are fixed; each custom role
 * is a column of checkboxes that saves as you tick. Roles & permissions and billing
 * never belong to a custom role: billing is granted per person on the Members tab.
 */
export function RolesMatrix({
  roles,
  onSave,
  onDelete,
}: {
  roles: OrgCustomRoleVM[];
  onSave: SaveCustomRole;
  onDelete: (roleId: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = React.useState<OrgCustomRoleVM | 'new' | null>(null);
  const [deleting, setDeleting] = React.useState<OrgCustomRoleVM | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Ticks shown before the server confirms them, and the columns still saving.
  const [drafts, setDrafts] = React.useState<Record<string, CustomRolePermissionKey[]>>(
    {},
  );
  const [saving, setSaving] = React.useState<Record<string, boolean>>({});

  // Fresh roles from the server replace any confirmed drafts.
  React.useEffect(() => {
    setDrafts({});
  }, [roles]);

  const permissionsOf = (role: OrgCustomRoleVM) => drafts[role.id] ?? role.permissions;

  async function toggle(
    role: OrgCustomRoleVM,
    permission: CustomRolePermissionKey,
    on: boolean,
  ) {
    const current = permissionsOf(role);
    const next = CUSTOM_ROLE_PERMISSION_KEYS.filter((key) =>
      key === permission ? on : current.includes(key),
    );
    setDrafts((all) => ({ ...all, [role.id]: next }));
    setSaving((all) => ({ ...all, [role.id]: true }));
    const saved = await onSave(
      { name: role.name, description: role.description, permissions: next },
      role.id,
      {
        successMessage: `${role.name}: ${permissionLabel(permission)} ${on ? 'on' : 'off'}`,
      },
    );
    setSaving((all) => ({ ...all, [role.id]: false }));
    if (!saved) {
      setDrafts((all) => {
        const rest = { ...all };
        delete rest[role.id];
        return rest;
      });
    }
  }

  return (
    <AdminEditorPanel
      title="Roles and permissions"
      description="Owner, Admin and Staff are fixed. Make a custom role to choose exactly which admin areas a staff member can use; ticks save straight away."
      actions={
        <Button size="sm" onClick={() => setEditing('new')}>
          <Plus className="size-4" aria-hidden />
          New role
        </Button>
      }
    >
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table className={ADMIN_TABLE_CLASS} aria-label="Role permissions">
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                Permission
              </TableHead>
              {BUILT_IN_COLUMNS.map((role) => (
                <TableHead
                  key={role}
                  className={cn(ADMIN_TABLE_HEAD_CLASS, 'text-center')}
                  title={ORG_ROLE_DETAILS[role].description}
                >
                  <span className="inline-flex items-center gap-1">
                    {roleLabel(role)}
                    <Lock className="size-3 text-muted-foreground" aria-label="Fixed" />
                  </span>
                </TableHead>
              ))}
              {roles.map((role) => (
                <TableHead
                  key={role.id}
                  className={cn(ADMIN_TABLE_HEAD_CLASS, 'border-l text-center')}
                  title={role.description ?? undefined}
                >
                  <div className="flex items-center justify-center gap-1">
                    <div className="min-w-0">
                      <p className="truncate">{role.name}</p>
                      <p className="text-xs font-normal normal-case text-muted-foreground">
                        {role.memberCount === 1
                          ? '1 member'
                          : `${role.memberCount} members`}
                      </p>
                    </div>
                    <AdminRowActions
                      name={role.name}
                      pending={saving[role.id] ?? false}
                      className="justify-center"
                    >
                      <DropdownMenuItem onSelect={() => setEditing(role)}>
                        <Pencil className="size-4" />
                        Edit role
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => setDeleting(role)}
                      >
                        <Trash2 className="size-4" />
                        Delete
                      </DropdownMenuItem>
                    </AdminRowActions>
                  </div>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {ORG_PERMISSION_KEYS.map((permission) => (
              <TableRow key={permission} className="hover:bg-transparent">
                <TableCell className="py-3 pl-6">
                  <p className="font-medium">{permissionLabel(permission)}</p>
                  <p className="text-xs text-muted-foreground">
                    {ORG_PERMISSION_DETAILS[permission].description}
                  </p>
                </TableCell>
                {BUILT_IN_COLUMNS.map((role) => (
                  <TableCell key={role} className="text-center">
                    <FixedCell
                      has={BUILTIN_ROLE_PERMISSIONS[role].includes(permission)}
                      perPerson={permission === 'billing.manage'}
                    />
                  </TableCell>
                ))}
                {roles.map((role) => (
                  <TableCell key={role.id} className="border-l text-center">
                    {permission === 'billing.manage' ? (
                      <FixedCell has={false} perPerson />
                    ) : isCustomKey(permission) ? (
                      <Checkbox
                        className="mx-auto"
                        aria-label={`${permissionLabel(permission)} for ${role.name}`}
                        checked={permissionsOf(role).includes(permission)}
                        disabled={saving[role.id] ?? false}
                        onCheckedChange={(checked) =>
                          void toggle(role, permission, checked === true)
                        }
                      />
                    ) : (
                      <Checkbox
                        className="mx-auto"
                        aria-label={`${permissionLabel(permission)} for ${role.name}`}
                        title="Only owners and admins"
                        checked={false}
                        disabled
                      />
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <p className="text-xs text-muted-foreground">
        {roles.length === 0 &&
          'No custom roles yet. For example, a “Coordinator” who runs classrooms and assessments only. '}
        {NON_ADMIN_ROLES.map(roleLabel).join(', ')} don’t use the admin area: their access
        comes from their classrooms and families. Billing is granted to owners, admins and
        staff one person at a time on the Members tab.
      </p>

      {editing && (
        <CustomRoleDialog
          role={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            const saved = await onSave(input, editing === 'new' ? undefined : editing.id);
            if (saved) setEditing(null);
          }}
        />
      )}

      <AlertDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.memberCount
                ? `${deleting.memberCount} staff ${deleting.memberCount === 1 ? 'member goes' : 'members go'} back to the built-in Staff permissions.`
                : 'Nobody holds this role.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={async (event) => {
                event.preventDefault();
                if (!deleting) return;
                setBusy(true);
                const done = await onDelete(deleting.id);
                setBusy(false);
                if (done) setDeleting(null);
              }}
            >
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Delete role
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminEditorPanel>
  );
}

function FixedCell({ has, perPerson }: { has: boolean; perPerson: boolean }) {
  if (has) return <Check className="mx-auto size-4 text-success" aria-label="Yes" />;
  if (perPerson) return <span className="text-xs text-muted-foreground">If granted</span>;
  return <Minus className="mx-auto size-4 text-muted-foreground/50" aria-label="No" />;
}

function CustomRoleDialog({
  role,
  onClose,
  onSave,
}: {
  role: OrgCustomRoleVM | null;
  onClose: () => void;
  onSave: (input: OrgCustomRoleInput) => Promise<void>;
}) {
  const [name, setName] = React.useState(role?.name ?? '');
  const [description, setDescription] = React.useState(role?.description ?? '');
  const [permissions, setPermissions] = React.useState<CustomRolePermissionKey[]>(
    role?.permissions ?? [],
  );
  const [saving, setSaving] = React.useState(false);
  const [start, setStart] = React.useState<CustomRoleStart>('blank');

  const chooseStart = (value: CustomRoleStart) => {
    setStart(value);
    setPermissions(startingPermissions(value));
  };

  const toggle = (permission: CustomRolePermissionKey, on: boolean) =>
    setPermissions((current) =>
      CUSTOM_ROLE_PERMISSION_KEYS.filter((key) =>
        key === permission ? on : current.includes(key),
      ),
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form
          className="flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!name.trim() || saving) return;
            setSaving(true);
            await onSave({
              name: name.trim(),
              description: description.trim() || null,
              permissions,
            });
            setSaving(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>{role ? `Edit ${role.name}` : 'New custom role'}</DialogTitle>
            <DialogDescription>
              Staff with this role can use only the areas you switch on.
            </DialogDescription>
          </DialogHeader>
          <AdminField id="custom-role-name" label="Name" required>
            <Input
              id="custom-role-name"
              value={name}
              maxLength={60}
              required
              placeholder="Coordinator"
              onChange={(event) => setName(event.target.value)}
            />
          </AdminField>
          <AdminField id="custom-role-description" label="Description">
            <Textarea
              id="custom-role-description"
              value={description}
              maxLength={280}
              rows={2}
              placeholder="Runs classrooms and assessments."
              onChange={(event) => setDescription(event.target.value)}
            />
          </AdminField>
          {!role && (
            <FieldSet className="gap-2">
              <FieldLegend variant="label">Start from</FieldLegend>
              <RadioGroup
                value={start}
                onValueChange={(value) => chooseStart(value as CustomRoleStart)}
                className="flex flex-wrap gap-4"
              >
                {START_OPTIONS.map((option) => (
                  <div key={option.value} className="flex items-center gap-2">
                    <RadioGroupItem
                      id={`custom-role-start-${option.value}`}
                      value={option.value}
                    />
                    <Label htmlFor={`custom-role-start-${option.value}`}>
                      {option.label}
                    </Label>
                  </div>
                ))}
              </RadioGroup>
            </FieldSet>
          )}
          <FieldSet className="gap-2">
            <FieldLegend variant="label">Admin areas</FieldLegend>
            {CUSTOM_ROLE_PERMISSION_KEYS.map((permission) => {
              const id = `custom-role-${permission}`;
              return (
                <AdminToggleField
                  key={permission}
                  id={id}
                  label={permissionLabel(permission)}
                  description={ORG_PERMISSION_DETAILS[permission].description}
                  className="rounded-lg border p-3 hover:bg-muted/40"
                >
                  <Checkbox
                    id={id}
                    checked={permissions.includes(permission)}
                    onCheckedChange={(checked) => toggle(permission, checked === true)}
                  />
                </AdminToggleField>
              );
            })}
          </FieldSet>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <AdminSubmitButton pending={saving} disabled={!name.trim()}>
              {role ? 'Save role' : 'Create role'}
            </AdminSubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
