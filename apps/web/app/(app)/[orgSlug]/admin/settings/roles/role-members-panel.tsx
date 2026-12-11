'use client';

import * as React from 'react';
import type {
  OrgCustomRoleVM,
  OrgRoleMemberVM,
  OrgRolesOverviewResponse,
  RoleKey,
} from '@iconicedu/shared-types';
import { ORG_ROLE_DETAILS } from '@iconicedu/shared-types';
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
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { AdminField, AdminSwitchField } from '@iconicedu/web/components/admin/admin-form';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { ChevronRight, Crown, Loader2, Search } from 'lucide-react';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { OrganizationGrants } from './organization-grants';
import { permissionLabel, ROLE_GROUPS, roleBadgeVariant, roleLabel } from './role-labels';

const PAGE_SIZE = 25;
const BUILT_IN = 'built-in';

type RoleFilter = 'all' | 'admins' | RoleKey;

const FILTERS: Array<{ value: RoleFilter; label: string }> = [
  { value: 'all', label: 'Everyone' },
  { value: 'admins', label: 'Owners, admins & staff' },
  { value: 'owner', label: 'Owners' },
  { value: 'admin', label: 'Admins' },
  { value: 'staff', label: 'Staff' },
  { value: 'educator', label: 'Tutors' },
  { value: 'guardian', label: 'Parents' },
  { value: 'child', label: 'Students' },
];

export type RoleMemberActions = {
  setRole: (member: OrgRoleMemberVM, role: RoleKey, on: boolean) => Promise<void>;
  setCustomRole: (member: OrgRoleMemberVM, customRoleId: string | null) => Promise<void>;
  makePrimaryOwner: (member: OrgRoleMemberVM) => Promise<boolean>;
};

/** Why a role switch is locked for this viewer, or null when they may change it. */
function lockReason(
  member: OrgRoleMemberVM,
  role: RoleKey,
  viewer: OrgRolesOverviewResponse['viewer'],
): string | null {
  if (role === 'owner' && member.isPrimaryOwner) {
    return 'The primary owner stays an owner. Transfer primary ownership first.';
  }
  if (role === 'owner' && !viewer.canManageOwners) {
    return 'Only the primary owner can add or remove owners.';
  }
  if (role === 'admin' && !viewer.canManageAdmins) {
    return 'Only owners can add or remove admins.';
  }
  if (member.accountId === viewer.accountId) return null;
  if (member.roles.includes('owner') && !viewer.canManageOwners) {
    return "You can't change an owner's roles.";
  }
  if (member.roles.includes('admin') && !viewer.canManageAdmins) {
    return "Only owners can change an admin's roles.";
  }
  return null;
}

function matchesFilter(member: OrgRoleMemberVM, filter: RoleFilter) {
  if (filter === 'all') return true;
  if (filter === 'admins') {
    return member.roles.some(
      (role) => role === 'owner' || role === 'admin' || role === 'staff',
    );
  }
  return member.roles.includes(filter);
}

export function RoleMembersPanel({
  overview,
  orgId,
  showOrganizationGrants,
  actions,
}: {
  overview: OrgRolesOverviewResponse;
  orgId: string;
  showOrganizationGrants: boolean;
  actions: RoleMemberActions;
}) {
  const [search, setSearch] = React.useState('');
  const [filter, setFilter] = React.useState<RoleFilter>('admins');
  const [limit, setLimit] = React.useState(PAGE_SIZE);
  const [openAccountId, setOpenAccountId] = React.useState<string | null>(null);

  const customRoleById = React.useMemo(
    () => new Map(overview.customRoles.map((role) => [role.id, role])),
    [overview.customRoles],
  );

  const filtered = React.useMemo(() => {
    const term = search.trim().toLowerCase();
    return overview.members.filter(
      (member) =>
        matchesFilter(member, filter) &&
        (!term ||
          member.displayName.toLowerCase().includes(term) ||
          (member.email ?? '').toLowerCase().includes(term)),
    );
  }, [filter, overview.members, search]);

  React.useEffect(() => setLimit(PAGE_SIZE), [filter, search]);

  const open =
    overview.members.find((member) => member.accountId === openAccountId) ?? null;

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-3 border-b bg-muted/30 px-6 py-4 md:flex-row md:items-center md:justify-between">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {filtered.length === 1 ? '1 person' : `${filtered.length} people`}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="flex h-9 items-center gap-2 rounded-lg border bg-background px-3 focus-within:ring-2 focus-within:ring-ring sm:w-64">
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="sr-only">Search people</span>
            <input
              className="flex-1 bg-transparent text-sm placeholder:text-muted-foreground focus:outline-none"
              placeholder="Search by name or email"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <Select
            value={filter}
            onValueChange={(value) => setFilter(value as RoleFilter)}
          >
            <SelectTrigger className="h-9 sm:w-52" aria-label="Filter by role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FILTERS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <Table className={ADMIN_TABLE_CLASS} aria-label="People and their roles">
        <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
          <TableRow>
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>Name</TableHead>
            <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Roles</TableHead>
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden md:table-cell')}>
              Admin access
            </TableHead>
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
              <span className="sr-only">Manage</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filtered.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={4} className="py-10 text-center text-muted-foreground">
                Nobody matches.
              </TableCell>
            </TableRow>
          ) : (
            filtered.slice(0, limit).map((member) => (
              <TableRow
                key={member.accountId}
                className={cn(ADMIN_TABLE_ROW_CLASS, 'cursor-pointer')}
                onClick={() => setOpenAccountId(member.accountId)}
              >
                <TableCell className="py-3 pl-6">
                  <p className="truncate font-medium">{member.displayName}</p>
                  {member.email && (
                    <p className="truncate text-xs text-muted-foreground">
                      {member.email}
                    </p>
                  )}
                </TableCell>
                <TableCell>
                  <MemberRoleBadges member={member} />
                </TableCell>
                <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                  <AccessSummary
                    member={member}
                    customRole={
                      member.customRoleId
                        ? customRoleById.get(member.customRoleId)
                        : undefined
                    }
                  />
                </TableCell>
                <TableCell className="pr-6 text-right">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground"
                    aria-label={`Manage roles for ${member.displayName}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenAccountId(member.accountId);
                    }}
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      {filtered.length > limit && (
        <div className="border-t px-6 py-3 text-center">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLimit((n) => n + PAGE_SIZE)}
          >
            Show more ({filtered.length - limit} left)
          </Button>
        </div>
      )}

      {open && (
        <MemberRolesDialog
          member={open}
          overview={overview}
          orgId={orgId}
          showOrganizationGrants={showOrganizationGrants}
          actions={actions}
          onClose={() => setOpenAccountId(null)}
        />
      )}
    </div>
  );
}

function MemberRoleBadges({ member }: { member: OrgRoleMemberVM }) {
  if (member.roles.length === 0) {
    return <span className="text-sm text-muted-foreground">No role</span>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {member.isPrimaryOwner && (
        <Badge className="gap-1">
          <Crown className="size-3" aria-hidden />
          Primary owner
        </Badge>
      )}
      {member.roles
        .filter((role) => !(member.isPrimaryOwner && role === 'owner'))
        .map((role) => (
          <Badge key={role} variant={roleBadgeVariant(role)}>
            {roleLabel(role)}
          </Badge>
        ))}
    </div>
  );
}

function AccessSummary({
  member,
  customRole,
}: {
  member: OrgRoleMemberVM;
  customRole?: OrgCustomRoleVM;
}) {
  if (member.permissions.length === 0) return <span>None</span>;
  if (customRole) return <span>{customRole.name}</span>;
  if (member.roles.includes('owner')) return <span>Everything</span>;
  return (
    <span>
      {member.permissions.length === 1
        ? permissionLabel(member.permissions[0]!)
        : `${member.permissions.length} areas`}
    </span>
  );
}

function MemberRolesDialog({
  member,
  overview,
  orgId,
  showOrganizationGrants,
  actions,
  onClose,
}: {
  member: OrgRoleMemberVM;
  overview: OrgRolesOverviewResponse;
  orgId: string;
  showOrganizationGrants: boolean;
  actions: RoleMemberActions;
  onClose: () => void;
}) {
  const [pending, setPending] = React.useState<string | null>(null);
  const [confirmPrimary, setConfirmPrimary] = React.useState(false);
  const { viewer } = overview;
  const isStaffOnly =
    member.roles.includes('staff') &&
    !member.roles.includes('owner') &&
    !member.roles.includes('admin');
  const canTransfer =
    viewer.canManageOwners &&
    member.roles.includes('owner') &&
    !member.isPrimaryOwner &&
    member.accountId !== viewer.accountId;

  async function run(key: string, task: () => Promise<unknown>) {
    setPending(key);
    try {
      await task();
    } finally {
      setPending(null);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{member.displayName}</DialogTitle>
          <DialogDescription>{member.email ?? 'No email on record'}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-6">
          {ROLE_GROUPS.map((group) => (
            <fieldset key={group.label} className="flex flex-col gap-2">
              <legend className="text-sm font-semibold">{group.label}</legend>
              <p className="-mt-1 mb-1 text-xs text-muted-foreground">
                {group.description}
              </p>
              {group.roles.map((role) => {
                const reason = lockReason(member, role, viewer);
                const id = `member-role-${role}`;
                const on = member.roles.includes(role);
                return (
                  <AdminSwitchField
                    key={role}
                    id={id}
                    label={roleLabel(role)}
                    description={reason ?? ORG_ROLE_DETAILS[role].description}
                  >
                    {pending === role && (
                      <Loader2 className="size-4 animate-spin text-muted-foreground" />
                    )}
                    <Switch
                      id={id}
                      checked={on}
                      disabled={Boolean(reason) || pending !== null}
                      onCheckedChange={(checked) =>
                        void run(role, () => actions.setRole(member, role, checked))
                      }
                    />
                  </AdminSwitchField>
                );
              })}
            </fieldset>
          ))}

          {isStaffOnly && (
            <AdminField
              id="member-custom-role"
              label="Staff permissions"
              description={
                overview.customRoles.length === 0
                  ? 'Create a custom role on the Roles tab to narrow or widen staff access.'
                  : undefined
              }
            >
              <Select
                value={member.customRoleId ?? BUILT_IN}
                disabled={pending !== null}
                onValueChange={(value) =>
                  void run('custom-role', () =>
                    actions.setCustomRole(member, value === BUILT_IN ? null : value),
                  )
                }
              >
                <SelectTrigger id="member-custom-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={BUILT_IN}>Built-in Staff</SelectItem>
                  {overview.customRoles.map((role) => (
                    <SelectItem key={role.id} value={role.id}>
                      {role.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </AdminField>
          )}

          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold">Admin access</p>
            {member.permissions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No admin areas.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {member.permissions.map((permission) => (
                  <Badge key={permission} variant="outline">
                    {permissionLabel(permission)}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {canTransfer && (
            <div className="flex items-center justify-between gap-4 rounded-lg border border-dashed p-3">
              <div className="grid gap-0.5">
                <p className="text-sm font-medium">Primary owner</p>
                <p className="text-xs text-muted-foreground">
                  Hand over primary ownership. You stay an owner.
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setConfirmPrimary(true)}>
                Make primary owner
              </Button>
            </div>
          )}

          {showOrganizationGrants && (
            <OrganizationGrants
              orgId={orgId}
              accountId={member.accountId}
              eligibleForBilling={member.roles.some(
                (role) => role === 'owner' || role === 'admin' || role === 'staff',
              )}
            />
          )}
        </div>

        <AlertDialog open={confirmPrimary} onOpenChange={setConfirmPrimary}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Make {member.displayName} the primary owner?
              </AlertDialogTitle>
              <AlertDialogDescription>
                They alone will be able to add or remove owners and hand primary ownership
                on. You stay an owner.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending !== null}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={pending !== null}
                onClick={(event) => {
                  event.preventDefault();
                  void run('primary', async () => {
                    if (await actions.makePrimaryOwner(member)) setConfirmPrimary(false);
                  });
                }}
              >
                Make primary owner
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
