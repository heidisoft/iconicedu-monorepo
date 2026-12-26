'use client';

import * as React from 'react';
import {
  BUILTIN_ROLE_PERMISSIONS,
  CUSTOM_ROLE_PERMISSION_KEYS,
  ORG_PERMISSION_SECTIONS,
  isOwnerGrantedPermissionKey,
  ORG_PERMISSION_DETAILS,
  ORG_ROLE_DETAILS,
  STANDARD_ROLE_TEMPLATES,
  normalizeCustomRolePermissions,
  setPermission,
  type CustomRolePermissionKey,
  type EditableBuiltinRoleKey,
  type OrgBuiltinRoleVM,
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
  Badge,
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
import {
  Check,
  Loader2,
  Lock,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { permissionLabel, roleLabel } from './role-labels';

/** Roles that never reach the admin area, listed under the grid instead of in it. */
const NON_ADMIN_ROLES: RoleKey[] = ['educator', 'guardian', 'child'];

/** Where a new custom role's switches start. */
export type CustomRoleStart = 'blank' | 'staff' | 'admin' | StandardRoleId;
type StandardRoleId = (typeof STANDARD_ROLE_TEMPLATES)[number]['id'];

const START_OPTIONS: Array<{ value: CustomRoleStart; label: string }> = [
  { value: 'blank', label: 'Nothing' },
  ...STANDARD_ROLE_TEMPLATES.map(({ id, name }) => ({ value: id, label: name })),
  { value: 'staff', label: 'Staff' },
  { value: 'admin', label: 'Admin' },
];

/** The permissions a custom role may hold, copied from a standard or built-in role. */
export function startingPermissions(
  start: CustomRoleStart,
  builtinRoles: readonly OrgBuiltinRoleVM[] = [],
  { withBilling = true }: { withBilling?: boolean } = {},
): CustomRolePermissionKey[] {
  if (start === 'blank') return [];
  const standard = STANDARD_ROLE_TEMPLATES.find((role) => role.id === start);
  if (standard) return [...standard.permissions];
  const current = builtinRoles.find((role) => role.roleKey === start);
  return normalizeCustomRolePermissions(
    current?.permissions ?? BUILTIN_ROLE_PERMISSIONS[start as 'staff' | 'admin'],
  ).filter((key) => withBilling || !isOwnerGrantedPermissionKey(key));
}

function isCustomKey(
  permission: OrgPermissionKey,
): permission is CustomRolePermissionKey {
  return (CUSTOM_ROLE_PERMISSION_KEYS as readonly string[]).includes(permission);
}

/** Rows of the grid: a section heading where a section has several permissions. */
type MatrixRow =
  | { kind: 'area'; id: string; label: string }
  | { kind: 'permission'; permission: OrgPermissionKey; nested: boolean };

const MATRIX_ROWS: MatrixRow[] = ORG_PERMISSION_SECTIONS.flatMap(
  (section): MatrixRow[] => {
    const nested = section.permissions.length > 1;
    return [
      ...(nested
        ? [{ kind: 'area' as const, id: section.id, label: section.label }]
        : []),
      ...section.permissions.map((permission) => ({
        kind: 'permission' as const,
        permission,
        nested,
      })),
    ];
  },
);

export type SaveCustomRole = (
  input: OrgCustomRoleInput,
  roleId?: string,
  options?: { successMessage?: string },
) => Promise<boolean>;

export type BuiltinRoleActions = {
  save: (
    roleKey: EditableBuiltinRoleKey,
    permissions: CustomRolePermissionKey[],
    successMessage: string,
  ) => Promise<boolean>;
  reset: (roleKey: EditableBuiltinRoleKey) => Promise<boolean>;
};

/** A column of the grid: a built-in role or a custom one. */
type Column =
  | { kind: 'owner' }
  | { kind: 'builtin'; role: OrgBuiltinRoleVM; editable: boolean }
  | { kind: 'custom'; role: OrgCustomRoleVM };

const columnKey = (column: Column) =>
  column.kind === 'owner'
    ? 'owner'
    : column.kind === 'builtin'
      ? column.role.roleKey
      : column.role.id;

const columnName = (column: Column) =>
  column.kind === 'custom'
    ? column.role.name
    : roleLabel(column.kind === 'owner' ? 'owner' : column.role.roleKey);

/**
 * One grid of permissions by role, grouped by admin area. Owner always holds
 * everything. Owners may change what Admin and Staff can do; each custom role is a
 * column of checkboxes. Ticks save straight away. Roles & permissions is never
 * switchable; billing and the finance report are, but only by owners (the API checks).
 */
export function RolesMatrix({
  roles,
  builtinRoles = [],
  canEditBuiltinRoles = false,
  canChangeBilling = false,
  onSave,
  onDelete,
  builtinActions,
}: {
  roles: OrgCustomRoleVM[];
  builtinRoles?: OrgBuiltinRoleVM[];
  canEditBuiltinRoles?: boolean;
  /** Owners alone may tick or untick billing and finance report permissions. */
  canChangeBilling?: boolean;
  onSave: SaveCustomRole;
  onDelete: (roleId: string) => Promise<boolean>;
  builtinActions?: BuiltinRoleActions;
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
  }, [roles, builtinRoles]);

  const columns: Column[] = [
    { kind: 'owner' },
    ...builtinRoles.map(
      (role): Column => ({
        kind: 'builtin',
        role,
        editable: canEditBuiltinRoles && Boolean(builtinActions),
      }),
    ),
    ...roles.map((role): Column => ({ kind: 'custom', role })),
  ];

  const permissionsOf = (column: Column): readonly OrgPermissionKey[] => {
    if (column.kind === 'owner') return BUILTIN_ROLE_PERMISSIONS.owner;
    return drafts[columnKey(column)] ?? column.role.permissions;
  };

  async function toggle(
    column: Exclude<Column, { kind: 'owner' }>,
    permission: CustomRolePermissionKey,
    on: boolean,
  ) {
    const key = columnKey(column);
    const next = setPermission(permissionsOf(column), permission, on);
    const message = `${columnName(column)}: ${permissionLabel(permission)} ${on ? 'on' : 'off'}`;
    setDrafts((all) => ({ ...all, [key]: next }));
    setSaving((all) => ({ ...all, [key]: true }));
    const saved =
      column.kind === 'builtin'
        ? await builtinActions!.save(column.role.roleKey, next, message)
        : await onSave(
            {
              name: column.role.name,
              description: column.role.description,
              permissions: next,
            },
            column.role.id,
            { successMessage: message },
          );
    setSaving((all) => ({ ...all, [key]: false }));
    if (!saved) {
      setDrafts((all) => {
        const rest = { ...all };
        delete rest[key];
        return rest;
      });
    }
  }

  function cell(column: Column, permission: OrgPermissionKey) {
    const has = permissionsOf(column).includes(permission);
    const name = columnName(column);
    const label = `${permissionLabel(permission)} for ${name}`;
    if (
      column.kind !== 'owner' &&
      isOwnerGrantedPermissionKey(permission) &&
      !canChangeBilling
    ) {
      return <FixedCell has={has} />;
    }
    if (column.kind === 'owner' || !isCustomKey(permission)) {
      if (column.kind === 'custom') {
        return (
          <Checkbox
            className="mx-auto"
            aria-label={label}
            title="Only owners and admins"
            checked={false}
            disabled
          />
        );
      }
      return <FixedCell has={has} />;
    }
    if (column.kind === 'builtin' && !column.editable) {
      return <FixedCell has={has} />;
    }
    return (
      <Checkbox
        className="mx-auto"
        aria-label={label}
        checked={has}
        disabled={saving[columnKey(column)] ?? false}
        onCheckedChange={(checked) => void toggle(column, permission, checked === true)}
      />
    );
  }

  return (
    <AdminEditorPanel
      title="Roles and permissions"
      description={
        canEditBuiltinRoles
          ? 'Owner holds everything. Choose what Admin and Staff can do in this organization, or make a custom role for particular staff members; ticks save straight away.'
          : 'Owner, Admin and Staff are set by the organization’s owners. Make a custom role to choose exactly what a staff member can do; ticks save straight away.'
      }
      actions={
        <Button size="sm" onClick={() => setEditing('new')}>
          <Plus className="size-4" aria-hidden />
          New role
        </Button>
      }
    >
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table className={ADMIN_TABLE_CLASS} aria-label="Role permissions">
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                Permission
              </TableHead>
              {columns.map((column) => (
                <TableHead
                  key={columnKey(column)}
                  className={cn(
                    ADMIN_TABLE_HEAD_CLASS,
                    'text-center',
                    column.kind === 'custom' && 'border-l',
                  )}
                  title={
                    column.kind === 'custom'
                      ? (column.role.description ?? undefined)
                      : ORG_ROLE_DETAILS[
                          column.kind === 'owner' ? 'owner' : column.role.roleKey
                        ].description
                  }
                >
                  <ColumnHeading
                    column={column}
                    pending={saving[columnKey(column)] ?? false}
                    onEdit={(role) => setEditing(role)}
                    onDelete={(role) => setDeleting(role)}
                    onReset={(roleKey) => void builtinActions?.reset(roleKey)}
                  />
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {MATRIX_ROWS.map((row) =>
              row.kind === 'area' ? (
                <TableRow
                  key={`area-${row.id}`}
                  className="bg-muted/30 hover:bg-muted/30"
                >
                  <TableCell
                    colSpan={columns.length + 1}
                    className="py-2 pl-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                  >
                    {row.label}
                  </TableCell>
                </TableRow>
              ) : (
                <TableRow key={row.permission} className="hover:bg-transparent">
                  <TableCell className={cn('py-3', row.nested ? 'pl-10' : 'pl-6')}>
                    <p className="font-medium">{permissionLabel(row.permission)}</p>
                    <p className="text-xs text-muted-foreground">
                      {ORG_PERMISSION_DETAILS[row.permission].description}
                    </p>
                  </TableCell>
                  {columns.map((column) => (
                    <TableCell
                      key={columnKey(column)}
                      className={cn(
                        'text-center',
                        column.kind === 'custom' && 'border-l',
                      )}
                    >
                      {cell(column, row.permission)}
                    </TableCell>
                  ))}
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      </div>

      <p className="text-xs text-muted-foreground">
        {roles.length === 0 &&
          'No custom roles yet. For example, a “Scheduler” who can view classrooms and change schedules only. '}
        {NON_ADMIN_ROLES.map(roleLabel).join(', ')} don’t use the admin area: their access
        comes from their classrooms and families. Billing is granted to owners, admins and
        staff one person at a time on the Members tab.
      </p>

      {editing && (
        <CustomRoleDialog
          role={editing === 'new' ? null : editing}
          builtinRoles={builtinRoles}
          canChangeBilling={canChangeBilling}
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
                ? `${deleting.memberCount} staff ${deleting.memberCount === 1 ? 'member goes' : 'members go'} back to the Staff role’s permissions.`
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

function ColumnHeading({
  column,
  pending,
  onEdit,
  onDelete,
  onReset,
}: {
  column: Column;
  pending: boolean;
  onEdit: (role: OrgCustomRoleVM) => void;
  onDelete: (role: OrgCustomRoleVM) => void;
  onReset: (roleKey: EditableBuiltinRoleKey) => void;
}) {
  if (column.kind === 'owner' || (column.kind === 'builtin' && !column.editable)) {
    const customized = column.kind === 'builtin' && column.role.customized;
    return (
      <span className="inline-flex items-center gap-1">
        {columnName(column)}
        <Lock className="size-3 text-muted-foreground" aria-label="Fixed" />
        {customized && (
          <Badge variant="outline" className="ml-1 text-[10px] font-normal normal-case">
            Customized
          </Badge>
        )}
      </span>
    );
  }
  if (column.kind === 'builtin') {
    return (
      <div className="flex items-center justify-center gap-1">
        <div className="min-w-0">
          <p className="truncate">{columnName(column)}</p>
          <p className="text-xs font-normal normal-case text-muted-foreground">
            {column.role.customized ? 'Customized' : 'Default'}
          </p>
        </div>
        {column.role.customized && (
          <AdminRowActions
            name={columnName(column)}
            pending={pending}
            className="justify-center"
          >
            <DropdownMenuItem onSelect={() => onReset(column.role.roleKey)}>
              <RotateCcw className="size-4" />
              Reset to default
            </DropdownMenuItem>
          </AdminRowActions>
        )}
      </div>
    );
  }
  const { role } = column;
  return (
    <div className="flex items-center justify-center gap-1">
      <div className="min-w-0">
        <p className="truncate">{role.name}</p>
        <p className="text-xs font-normal normal-case text-muted-foreground">
          {role.memberCount === 1 ? '1 member' : `${role.memberCount} members`}
        </p>
      </div>
      <AdminRowActions name={role.name} pending={pending} className="justify-center">
        <DropdownMenuItem onSelect={() => onEdit(role)}>
          <Pencil className="size-4" />
          Edit role
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => onDelete(role)}>
          <Trash2 className="size-4" />
          Delete
        </DropdownMenuItem>
      </AdminRowActions>
    </div>
  );
}

function FixedCell({ has }: { has: boolean }) {
  if (has) return <Check className="mx-auto size-4 text-success" aria-label="Yes" />;
  return <Minus className="mx-auto size-4 text-muted-foreground/50" aria-label="No" />;
}

function CustomRoleDialog({
  role,
  builtinRoles,
  canChangeBilling,
  onClose,
  onSave,
}: {
  role: OrgCustomRoleVM | null;
  builtinRoles: readonly OrgBuiltinRoleVM[];
  canChangeBilling: boolean;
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
    // A standard role brings its name and description; what someone typed is kept.
    const from = STANDARD_ROLE_TEMPLATES.find((item) => item.id === start);
    const to = STANDARD_ROLE_TEMPLATES.find((item) => item.id === value);
    if (!name.trim() || name === from?.name) setName(to?.name ?? '');
    if (!description.trim() || description === from?.description) {
      setDescription(to?.description ?? '');
    }
    setStart(value);
    setPermissions(
      startingPermissions(value, builtinRoles, { withBilling: canChangeBilling }),
    );
  };

  const toggle = (permission: CustomRolePermissionKey, on: boolean) =>
    setPermissions((current) => setPermission(current, permission, on));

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
              Staff with this role can do only what you switch on. Any classroom action
              includes viewing classrooms.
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
          {ORG_PERMISSION_SECTIONS.map((section) => {
            const switchable = section.permissions.filter(isCustomKey);
            if (!switchable.length) return null;
            const isLocked = (permission: OrgPermissionKey) =>
              isOwnerGrantedPermissionKey(permission) && !canChangeBilling;
            const allLocked = switchable.every(isLocked);
            return (
              <FieldSet key={section.id} className="gap-2">
                <FieldLegend variant="label">{section.label}</FieldLegend>
                {allLocked && (
                  <p className="-mt-1 text-xs text-muted-foreground">
                    Only owners can change {section.label.toLowerCase()} permissions.
                  </p>
                )}
                {switchable.map((permission) => {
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
                        disabled={isLocked(permission)}
                        onCheckedChange={(checked) =>
                          toggle(permission, checked === true)
                        }
                      />
                    </AdminToggleField>
                  );
                })}
              </FieldSet>
            );
          })}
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
