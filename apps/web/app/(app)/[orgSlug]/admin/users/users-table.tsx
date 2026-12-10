'use client';

import { useAdminListState } from '@iconicedu/web/components/admin/use-admin-list-state';

import * as React from 'react';
import { useRouter } from 'next/navigation';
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
  DropdownMenuItem,
  DropdownMenuSeparator,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFieldGroup,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { toast } from '@iconicedu/ui-web';
import { AvatarWithStatus } from '@iconicedu/ui-web/components/shared/avatar-with-status';
import {
  getAvatarLocationLabel,
  getAvatarRoleLabel,
} from '@iconicedu/ui-web/components/shared/avatar-with-status';
import {
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Copy,
  GraduationCap,
  Loader2,
  MessageCircle,
  Shield,
  Trash2,
  User,
  Users,
} from '@iconicedu/ui-web';
import { Link2, MailPlus } from 'lucide-react';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';

import { AdminFilterBar } from '@iconicedu/web/components/admin/admin-filter-bar';
import {
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ADMIN_LIST_REFRESHING_CLASS,
  AdminLoadingBar,
  AdminTableRowsSkeleton,
} from '@iconicedu/web/components/admin/admin-skeletons';
import { AdminPageHeading } from '@iconicedu/web/components/admin/admin-page-layout';
import {
  USER_VIEWS,
  userEditHref,
  type UserViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/user-views';
import { InviteUserDialog } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/invite-dialog';
import {
  buildAdminUserDmPath,
  USERS_PAGE_SIZE,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/users-table.utils';
import type { AdminUserRow, AdminUserRowsPage } from '@iconicedu/web/lib/admin/users';
import type { AvatarSource, ThemeKey } from '@iconicedu/shared-types';

export type UserRow = AdminUserRow;

type UsersTableProps = {
  orgSlug: string;
  /** Default first page rendered on the server; skips the initial client fetch. */
  initialPage?: AdminUserRowsPage | null;
  /** The preset view from the People menu; it fixes the role or status filter. */
  view?: UserViewId;
};

type SortBy = 'recently_active' | 'created';

type ListQuery = {
  page: number;
  search: string;
  status: string;
  role: string;
  sortBy: SortBy;
};

function queryKey(query: ListQuery) {
  return JSON.stringify(query);
}

/** Soft status pills, matching the user page's header. */
const STATUS_BADGE_CLASSES: Record<string, string> = {
  active: 'border-success/30 bg-success/10 text-success',
  invited: 'border-warning/30 bg-warning/10 text-warning',
  archived: 'border-destructive/30 bg-destructive/10 text-destructive',
};

const PROFILE_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  educator: GraduationCap,
  staff: Briefcase,
  guardian: Users,
  child: Shield,
  owner: Shield,
  default: User,
};

const PAGE_SIZE = USERS_PAGE_SIZE;
const ROLE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'guardian', label: 'Parent' },
  { value: 'educator', label: 'Tutor' },
  { value: 'child', label: 'Student' },
  { value: 'staff', label: 'Staff' },
  { value: 'admin', label: 'Admin' },
  { value: 'owner', label: 'Owner' },
];

const ROLE_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'unassigned', label: 'Unassigned' },
  { value: 'pending', label: 'Pending review' },
  { value: 'active', label: 'Approved' },
  { value: 'blocked', label: 'Blocked' },
];

function formatRelativeLastSeen(value?: string | null): string | null {
  if (!value) {
    return null;
  }

  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) {
    return null;
  }

  const diffMs = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diffMs / 60000);

  if (minutes < 1) return 'just now';
  if (minutes < 5) return 'few mins ago';
  if (minutes < 60) return `${minutes} mins ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hr' : 'hrs'} ago`;

  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? 'day' : 'days'} ago`;

  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`;

  const months = Math.floor(days / 30);
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'} ago`;

  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

function getPageNumbers(current: number, total: number): (number | -1)[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | -1)[] = [1];
  if (current > 3) pages.push(-1);
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) {
    pages.push(p);
  }
  if (current < total - 2) pages.push(-1);
  pages.push(total);
  return pages;
}

function getUserDisplayName(row: AdminUserRow): string {
  const firstName = row.firstName?.trim() ?? '';
  const lastName = row.lastName?.trim() ?? '';
  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim();
  if (fullName) return fullName;
  return row.displayName?.trim() || row.email || 'Unnamed';
}

const LIST_DEFAULTS = {
  search: '',
  pageIndex: 1,
  statusFilter: 'all',
  roleFilter: 'all',
  sortBy: 'recently_active' as SortBy,
};

export function UsersTable({ orgSlug, initialPage, view = 'all' }: UsersTableProps) {
  const router = useRouter();
  const preset = USER_VIEWS[view];
  // Each view keeps its own saved filters; stable so the saved state restores once.
  const listDefaults = React.useMemo(
    () => ({
      ...LIST_DEFAULTS,
      roleFilter: preset.role as string,
      statusFilter: preset.status as string,
    }),
    [preset],
  );
  const defaultQueryKey = queryKey({
    page: 1,
    search: '',
    status: preset.status,
    role: preset.role,
    sortBy: 'recently_active',
  });
  const [confirmDeleteUser, setConfirmDeleteUser] = React.useState<UserRow | null>(null);
  const [rowActionLoading, setRowActionLoading] = React.useState<string | null>(null);
  const [loginLink, setLoginLink] = React.useState<string | null>(null);
  const [linkDialogOpen, setLinkDialogOpen] = React.useState(false);
  const [loginLinkLoading, setLoginLinkLoading] = React.useState(false);
  const [editUser, setEditUser] = React.useState<UserRow | null>(null);
  const [editForm, setEditForm] = React.useState({
    email: '',
    displayName: '',
    firstName: '',
    lastName: '',
    primaryRole: 'unassigned',
    roleStatus: 'unassigned',
  });
  const [editSaving, setEditSaving] = React.useState(false);

  // Lazy-load state
  const [rows, setRows] = React.useState<AdminUserRow[]>(initialPage?.rows ?? []);
  const [total, setTotal] = React.useState(initialPage?.total ?? 0);
  const [pageCount, setPageCount] = React.useState(initialPage?.pageCount ?? 1);
  const [loading, setLoading] = React.useState(!initialPage);
  const [fetchError, setFetchError] = React.useState<string | null>(null);

  const {
    state: { search, pageIndex, statusFilter, roleFilter, sortBy },
    setFilter,
    setPageIndex,
    resetFilters,
    debouncedSearch,
    ready,
  } = useAdminListState(
    view === 'all' ? `users:${orgSlug}` : `users:${orgSlug}:${view}`,
    listDefaults,
  );
  const setSearch = (value: string) => setFilter('search', value);
  const setStatusFilter = (value: string) => setFilter('statusFilter', value);
  const setRoleFilter = (value: string) => setFilter('roleFilter', value);
  const setSortBy = (value: SortBy) => setFilter('sortBy', value);

  // The query whose rows are on screen; the server-rendered page counts as loaded.
  const loadedKeyRef = React.useRef<string | null>(initialPage ? defaultQueryKey : null);
  const abortRef = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abortRef.current?.abort(), []);

  // Fetch a page from the API. Newer requests cancel older ones so a slow response
  // for a previous filter can never overwrite the current results.
  const fetchPage = React.useCallback(
    async (page: number) => {
      const query: ListQuery = {
        page,
        search: debouncedSearch,
        status: statusFilter,
        role: roleFilter,
        sortBy,
      };
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setFetchError(null);
      try {
        const params = new URLSearchParams({
          orgSlug,
          page: String(page),
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
          ...(roleFilter !== 'all' ? { role: roleFilter } : {}),
          ...(sortBy !== 'recently_active' ? { sortBy } : {}),
        });
        const res = await fetch(`/api/admin/users/list?${params.toString()}`, {
          signal: controller.signal,
        });
        const json = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok || !json.success) throw new Error(json.message ?? 'Failed to load');
        setRows(json.rows);
        setTotal(json.total);
        setPageCount(json.pageCount);
        loadedKeyRef.current = queryKey(query);
      } catch (err) {
        if (controller.signal.aborted) return;
        setFetchError(err instanceof Error ? err.message : 'Failed to load users');
      } finally {
        if (abortRef.current === controller) setLoading(false);
      }
    },
    [orgSlug, debouncedSearch, statusFilter, roleFilter, sortBy],
  );

  React.useEffect(() => {
    if (!ready) return;
    const key = queryKey({
      page: pageIndex,
      search: debouncedSearch,
      status: statusFilter,
      role: roleFilter,
      sortBy,
    });
    if (key === loadedKeyRef.current) {
      abortRef.current?.abort();
      setLoading(false);
      setFetchError(null);
      return;
    }
    void fetchPage(pageIndex);
  }, [ready, fetchPage, pageIndex, debouncedSearch, statusFilter, roleFilter, sortBy]);

  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const openDeleteDialog = (row: UserRow) => {
    setConfirmDeleteUser(row);
  };

  const openEditDialog = (row: UserRow) => {
    setEditUser(row);
    setEditForm({
      email: row.email ?? '',
      displayName: row.displayName ?? '',
      firstName: row.firstName ?? '',
      lastName: row.lastName ?? '',
      primaryRole: row.primaryRole ?? 'unassigned',
      roleStatus: row.roleStatus ?? 'unassigned',
    });
  };

  const handleStartDirectMessage = (row: UserRow) => {
    if (!row.profileId) {
      toast.error(
        'This user does not have a profile yet. Invite or activate them first.',
      );
      return;
    }
    router.push(buildAdminUserDmPath(orgSlug, row.profileId));
  };

  const handleEditSave = async () => {
    if (!editUser) {
      return;
    }

    if (!editForm.email.trim()) {
      toast.error('Email is required');
      return;
    }

    setEditSaving(true);
    try {
      const response = await fetch('/api/admin/users/update-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accountId: editUser.id,
          email: editForm.email,
          displayName: editForm.displayName,
          firstName: editForm.firstName,
          lastName: editForm.lastName,
          primaryRole: editForm.primaryRole,
          roleStatus: editForm.roleStatus,
        }),
      });

      const result = await response.json();
      if (!result?.success) {
        throw new Error(result?.message ?? 'Failed to update user');
      }

      toast.success('Profile updated');
      setEditUser(null);
      void fetchPage(pageIndex);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to update user.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDeleteUser) {
      return;
    }
    setDeletingId(confirmDeleteUser.id);
    try {
      const response = await fetch('/api/admin/users/delete-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ accountId: confirmDeleteUser.id }),
      });
      const result = await response.json();
      if (!result?.success) {
        throw new Error(result?.message ?? 'Failed to delete user');
      }
      setConfirmDeleteUser(null);
      void fetchPage(pageIndex);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Unable to delete user.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleRowInviteAction = async (row: UserRow, mode: 'invite' | 'link') => {
    if (rowActionLoading) {
      return;
    }
    setRowActionLoading(row.id);
    if (mode === 'link') {
      setLoginLinkLoading(true);
    }
    try {
      const redirectTo = `${window.location.origin.replace(/\/$/, '')}/auth/callback?profileKind=${encodeURIComponent(
        row.profileKind ?? 'guardian',
      )}`;
      const response = await fetch('/api/admin/users/invite-row', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: row.id,
          profileKind: row.profileKind ?? 'guardian',
          mode,
          linkType: mode === 'invite' ? 'invite' : 'magiclink',
          intent: mode === 'link' ? 'login' : 'get-started',
          redirectTo,
        }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result?.message ?? 'Unable to perform invite action');
      }

      if (mode === 'link') {
        const link = result?.payload?.actionLink ?? result?.payload?.inviteUrl;
        if (!link) {
          throw new Error('Invite link missing');
        }
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(link);
        }
        setLoginLink(link);
        setLinkDialogOpen(true);
        toast.success('Invite link ready to copy');
      } else {
        toast.success('Magic link resent');
      }

      void fetchPage(pageIndex);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Invite action failed');
    } finally {
      setRowActionLoading(null);
      setLoginLinkLoading(false);
    }
  };

  const renderUserRow = (row: UserRow) => {
    const displayName = getUserDisplayName(row);
    const relativeLastSeen = formatRelativeLastSeen(row.lastSeenAt);
    const Icon =
      PROFILE_ICON_MAP[row.profileKind ?? 'default'] ?? PROFILE_ICON_MAP.default;
    const childCount = row.linkedChildAccountIds?.length ?? 0;
    const guardianNames = row.linkedGuardianNames ?? [];

    return (
      <TableRow
        key={row.id}
        className={cn(ADMIN_TABLE_ROW_CLASS, deletingId === row.id && 'opacity-50')}
      >
        <TableCell className="py-3 pl-6">
          <div className="flex min-w-0 items-center gap-3">
            <AvatarWithStatus
              accountId={row.id}
              profileId={row.profileId ?? null}
              name={displayName}
              avatar={{
                source: resolveAvatarSource(row.avatarSource),
                url: row.avatarUrl ?? null,
                seed:
                  resolveAvatarSource(row.avatarSource) === 'seed'
                    ? (row.email ?? undefined)
                    : undefined,
              }}
              themeKey={resolveThemeKey(row.themeKey)}
              email={row.email ?? null}
              roleLabel={getAvatarRoleLabel(row.profileKind ?? null)}
              timezone={row.timezone ?? null}
              locationLabel={getAvatarLocationLabel({
                city: null,
                region: null,
                countryName: row.countryName ?? null,
              })}
              onMessageClick={
                row.profileId ? () => handleStartDirectMessage(row) : undefined
              }
              sizeClassName="size-9"
            />
            <div className="min-w-0">
              <p className="truncate font-medium">{displayName}</p>
              {(row.email || row.phone) && (
                <p className="truncate text-xs text-muted-foreground">
                  {row.email ?? row.phone}
                </p>
              )}
            </div>
          </div>
        </TableCell>
        <TableCell className="hidden sm:table-cell">
          {row.profileKind ? (
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1.5 text-sm">
                <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                {row.profileKind.charAt(0).toUpperCase() + row.profileKind.slice(1)}
              </span>
              {row.profileKind === 'guardian' && childCount > 0 && (
                <p className="text-xs text-muted-foreground">
                  {childCount} {childCount === 1 ? 'child' : 'children'}
                </p>
              )}
              {row.profileKind === 'child' && guardianNames.length > 0 && (
                <p
                  className="max-w-48 truncate text-xs text-muted-foreground"
                  title={guardianNames.join(', ')}
                >
                  {guardianNames.join(', ')}
                </p>
              )}
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </TableCell>
        <TableCell>
          <Badge
            variant="outline"
            className={cn(
              'text-xs capitalize',
              STATUS_BADGE_CLASSES[row.status] ?? 'text-muted-foreground',
            )}
          >
            {row.status}
          </Badge>
        </TableCell>
        <TableCell className="hidden text-muted-foreground md:table-cell">
          {row.countryName ?? '—'}
        </TableCell>
        <TableCell
          className="hidden text-muted-foreground lg:table-cell"
          suppressHydrationWarning
        >
          {relativeLastSeen ?? '—'}
        </TableCell>
        <TableCell className="pr-6">
          <AdminRowActions
            name={displayName}
            editTitle="Edit profile"
            onEdit={() => router.push(userEditHref(orgSlug, row.id, view))}
            pending={rowActionLoading === row.id}
            disabled={Boolean(rowActionLoading) || deletingId === row.id}
          >
            <DropdownMenuItem
              disabled={!row.profileId}
              onSelect={() => handleStartDirectMessage(row)}
            >
              <MessageCircle className="size-4" />
              Send message
            </DropdownMenuItem>
            {row.status === 'invited' && (
              <DropdownMenuItem
                onSelect={() => void handleRowInviteAction(row, 'invite')}
              >
                <MailPlus className="size-4" />
                Resend invite
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => void handleRowInviteAction(row, 'link')}>
              <Link2 className="size-4" />
              Generate login link
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={deletingId === row.id}
              onSelect={() => openDeleteDialog(row)}
            >
              <Trash2 className="size-4" />
              Delete
            </DropdownMenuItem>
          </AdminRowActions>
        </TableCell>
      </TableRow>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <AdminPageHeading
        title={preset.title}
        description={preset.description}
        actions={<InviteUserDialog />}
      />

      <div className="rounded-xl border bg-card overflow-hidden">
        <div className="relative">
          {loading && <AdminLoadingBar label="Loading users" />}
          {/* Container header */}
          <div className="flex flex-col gap-3 border-b bg-muted/30 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="shrink-0 text-sm font-semibold">Members ({total})</h2>
            <AdminFilterBar
              embedded
              layout="toolbar"
              toolbarAction={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={resetFilters}
                  disabled={
                    !search &&
                    statusFilter === listDefaults.statusFilter &&
                    roleFilter === listDefaults.roleFilter &&
                    sortBy === listDefaults.sortBy
                  }
                >
                  Clear filters
                </Button>
              }
              search={search}
              onSearchChange={setSearch}
              filterGroups={[
                {
                  label: 'Status',
                  value: statusFilter,
                  options: [
                    { value: 'all', label: 'All' },
                    { value: 'active', label: 'Active' },
                    { value: 'invited', label: 'Invited' },
                    { value: 'archived', label: 'Archived' },
                  ],
                  onChange: setStatusFilter,
                },
                {
                  label: 'Role',
                  value: roleFilter,
                  options: [
                    { value: 'all', label: 'All' },
                    { value: 'guardian', label: 'Parent' },
                    { value: 'educator', label: 'Tutor' },
                    { value: 'child', label: 'Student' },
                    { value: 'staff', label: 'Staff' },
                  ],
                  onChange: setRoleFilter,
                },
                {
                  label: 'Sort',
                  value: sortBy,
                  options: [
                    { value: 'recently_active', label: 'Recently active' },
                    { value: 'created', label: 'Newest first' },
                  ],
                  onChange: (v: string) => setSortBy(v as 'recently_active' | 'created'),
                },
              ].filter(
                // A view fixes its own role or status, so that filter is not offered.
                (group) =>
                  (group.label !== 'Status' || preset.status === 'all') &&
                  (group.label !== 'Role' || preset.role === 'all'),
              )}
            />
          </div>
          <Table
            aria-busy={loading}
            aria-label="Members"
            className={cn(
              'transition-opacity',
              loading && rows.length > 0 && ADMIN_LIST_REFRESHING_CLASS,
            )}
          >
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>Name</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden sm:table-cell')}>
                  Role
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Status</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden md:table-cell')}>
                  Country
                </TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden lg:table-cell')}>
                  Last seen
                </TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {fetchError ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6} className="py-10 text-center text-destructive">
                    {fetchError}
                  </TableCell>
                </TableRow>
              ) : loading && rows.length === 0 ? (
                <AdminTableRowsSkeleton columns={6} rows={5} label="Loading users…" />
              ) : rows.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell
                    colSpan={6}
                    className="py-10 text-center text-muted-foreground"
                  >
                    No users found.
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => renderUserRow(row))
              )}
            </TableBody>
          </Table>
        </div>
        {/* Pagination */}
        {total > 0 && (
          <div className="flex items-center justify-between px-6 py-3 border-t">
            <p className="text-xs text-muted-foreground">
              {(pageIndex - 1) * PAGE_SIZE + 1}–{Math.min(pageIndex * PAGE_SIZE, total)}{' '}
              of {total}
            </p>
            {pageCount > 1 && (
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 w-8 p-0"
                  disabled={pageIndex <= 1}
                  onClick={() => setPageIndex((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                {getPageNumbers(pageIndex, pageCount).map((p, i) =>
                  p === -1 ? (
                    <span
                      key={`ellipsis-${i}`}
                      className="px-1 text-xs text-muted-foreground"
                    >
                      …
                    </span>
                  ) : (
                    <Button
                      key={p}
                      variant={p === pageIndex ? 'default' : 'outline'}
                      size="sm"
                      className="h-8 w-8 p-0 text-xs"
                      onClick={() => setPageIndex(p)}
                    >
                      {p}
                    </Button>
                  ),
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 w-8 p-0"
                  disabled={pageIndex >= pageCount}
                  onClick={() => setPageIndex((p) => Math.min(pageCount, p + 1))}
                  aria-label="Next page"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      <AlertDialog
        open={Boolean(confirmDeleteUser)}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmDeleteUser(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete account?</AlertDialogTitle>
            <AlertDialogDescription>
              Removing this account will delete every record tied to it, including
              profiles and family links. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="ghost" size="sm">
                Cancel
              </Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleDelete}
                disabled={Boolean(deletingId)}
              >
                {deletingId ? 'Deleting…' : 'Delete account'}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={linkDialogOpen} onOpenChange={(open) => setLinkDialogOpen(open)}>
        <DialogContent className="space-y-4 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Generated login link</DialogTitle>
            <DialogDescription>
              Copy this magic link and share it with the user.
            </DialogDescription>
          </DialogHeader>
          <div className="relative rounded-lg border border-border bg-muted px-3 py-2 text-sm">
            {loginLinkLoading && (
              <div className="absolute inset-0 flex items-center justify-center bg-card/80">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground wrap-break-word">
                {loginLink}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="px-2"
                disabled={!loginLink}
                onClick={async () => {
                  if (!loginLink || !navigator?.clipboard?.writeText) {
                    return;
                  }
                  await navigator.clipboard.writeText(loginLink);
                  toast.success('Invite link copied');
                }}
              >
                <Copy className="size-4" />
                <span className="sr-only">Copy login link</span>
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(editUser)}
        onOpenChange={(open) => {
          if (!open) {
            setEditUser(null);
          }
        }}
      >
        <DialogContent className="space-y-4 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit profile</DialogTitle>
            <DialogDescription>
              Update account email and profile name fields.
            </DialogDescription>
          </DialogHeader>
          <form
            id="quick-edit-user-form"
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void handleEditSave();
            }}
          >
            <AdminFieldGroup>
              <AdminField id="quick-edit-email" label="Email">
                <Input
                  id="quick-edit-email"
                  value={editForm.email}
                  onChange={(event) =>
                    setEditForm((prev) => ({ ...prev, email: event.target.value }))
                  }
                  placeholder="email@example.com"
                  type="email"
                />
              </AdminField>
              <AdminField id="quick-edit-display-name" label="Display name">
                <Input
                  id="quick-edit-display-name"
                  value={editForm.displayName}
                  onChange={(event) =>
                    setEditForm((prev) => ({ ...prev, displayName: event.target.value }))
                  }
                />
              </AdminField>
            </AdminFieldGroup>
            <AdminFieldGroup columns={2}>
              <AdminField id="quick-edit-first-name" label="First name">
                <Input
                  id="quick-edit-first-name"
                  value={editForm.firstName}
                  onChange={(event) =>
                    setEditForm((prev) => ({ ...prev, firstName: event.target.value }))
                  }
                />
              </AdminField>
              <AdminField id="quick-edit-last-name" label="Last name">
                <Input
                  id="quick-edit-last-name"
                  value={editForm.lastName}
                  onChange={(event) =>
                    setEditForm((prev) => ({ ...prev, lastName: event.target.value }))
                  }
                />
              </AdminField>
              <AdminField id="quick-edit-role" label="Role">
                <Select
                  value={editForm.primaryRole}
                  onValueChange={(value) =>
                    setEditForm((prev) => ({ ...prev, primaryRole: value }))
                  }
                >
                  <SelectTrigger id="quick-edit-role" className="w-full">
                    <SelectValue placeholder="Select role" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">Unassigned</SelectItem>
                    {ROLE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </AdminField>
              <AdminField id="quick-edit-role-status" label="Role approval status">
                <Select
                  value={editForm.roleStatus}
                  onValueChange={(value) =>
                    setEditForm((prev) => ({ ...prev, roleStatus: value }))
                  }
                >
                  <SelectTrigger id="quick-edit-role-status" className="w-full">
                    <SelectValue placeholder="Select status" />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLE_STATUS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </AdminField>
            </AdminFieldGroup>
          </form>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditUser(null)}
              disabled={editSaving}
            >
              Cancel
            </Button>
            <AdminSubmitButton
              form="quick-edit-user-form"
              pending={editSaving}
              pendingLabel="Saving…"
            >
              Save changes
            </AdminSubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function resolveAvatarSource(value?: string | null): AvatarSource {
  if (value === 'upload' || value === 'external') {
    return value;
  }
  return 'seed';
}

function resolveThemeKey(value?: string | null): ThemeKey | null {
  if (!value) {
    return null;
  }
  return value as ThemeKey;
}
