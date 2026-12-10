'use client';

import * as React from 'react';
import {
  BUILTIN_ROLE_PERMISSIONS,
  CUSTOM_ROLE_PERMISSION_KEYS,
  ORG_PERMISSION_DETAILS,
  ORG_PERMISSION_KEYS,
  ORG_ROLE_DETAILS,
  type CustomRolePermissionKey,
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
import { Check, Loader2, Minus, Plus, Trash2 } from 'lucide-react';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import {
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { permissionLabel, roleLabel } from './role-labels';

const MATRIX_ROLES: RoleKey[] = [
  'owner',
  'admin',
  'staff',
  'educator',
  'guardian',
  'child',
];

/** Built-in roles as a permission matrix, like Brightbean's role table. */
export function BuiltInRolesMatrix() {
  const matrix = BUILTIN_ROLE_PERMISSIONS;
  return (
    <AdminEditorPanel
      title="Built-in roles"
      description="What each role can do. Give staff a custom role to change theirs."
    >
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table aria-label="Built-in role permissions">
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                Permission
              </TableHead>
              {MATRIX_ROLES.map((role) => (
                <TableHead
                  key={role}
                  className={cn(ADMIN_TABLE_HEAD_CLASS, 'text-center')}
                  title={ORG_ROLE_DETAILS[role].description}
                >
                  {roleLabel(role)}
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
                {MATRIX_ROLES.map((role) => {
                  const has = matrix[role].includes(permission);
                  const grantable =
                    !has &&
                    permission === 'billing.manage' &&
                    (role === 'owner' || role === 'admin' || role === 'staff');
                  return (
                    <TableCell key={role} className="text-center">
                      {has ? (
                        <Check className="mx-auto size-4 text-success" aria-label="Yes" />
                      ) : grantable ? (
                        <span className="text-xs text-muted-foreground">If granted</span>
                      ) : (
                        <Minus
                          className="mx-auto size-4 text-muted-foreground/50"
                          aria-label="No"
                        />
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </AdminEditorPanel>
  );
}

/** Org-defined roles for staff: a name and a set of switches. */
export function CustomRolesPanel({
  roles,
  onSave,
  onDelete,
}: {
  roles: OrgCustomRoleVM[];
  onSave: (input: OrgCustomRoleInput, roleId?: string) => Promise<boolean>;
  onDelete: (roleId: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = React.useState<OrgCustomRoleVM | 'new' | null>(null);
  const [deleting, setDeleting] = React.useState<OrgCustomRoleVM | null>(null);
  const [busy, setBusy] = React.useState(false);

  return (
    <AdminEditorPanel
      title="Custom roles"
      description="Give staff a custom role to choose exactly which admin areas they can use. Billing and roles stay with owners and admins."
      actions={
        <Button size="sm" onClick={() => setEditing('new')}>
          <Plus className="size-4" aria-hidden />
          New role
        </Button>
      }
    >
      {roles.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center">
          <p className="font-medium">No custom roles yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            For example, a “Coordinator” who runs classrooms and assessments only.
          </p>
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {roles.map((role) => (
            <li
              key={role.id}
              className="flex flex-col gap-3 rounded-xl border bg-card p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{role.name}</p>
                  {role.description && (
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {role.description}
                    </p>
                  )}
                </div>
                <AdminRowActions
                  name={role.name}
                  editTitle="Edit role"
                  onEdit={() => setEditing(role)}
                >
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setDeleting(role)}
                  >
                    <Trash2 className="size-4" />
                    Delete
                  </DropdownMenuItem>
                </AdminRowActions>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {role.permissions.length === 0 ? (
                  <span className="text-xs text-muted-foreground">No admin areas</span>
                ) : (
                  role.permissions.map((permission) => (
                    <Badge key={permission} variant="secondary">
                      {permissionLabel(permission)}
                    </Badge>
                  ))
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {role.memberCount === 1
                  ? '1 staff member'
                  : `${role.memberCount} staff members`}
              </p>
            </li>
          ))}
        </ul>
      )}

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

  const toggle = (permission: CustomRolePermissionKey, on: boolean) =>
    setPermissions((current) =>
      CUSTOM_ROLE_PERMISSION_KEYS.filter((key) =>
        key === permission ? on : current.includes(key),
      ),
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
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
