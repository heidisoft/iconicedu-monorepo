'use client';

import * as React from 'react';
import {
  ALL_ADMIN_ACTIONS,
  type ChannelActionPermissions,
} from '@iconicedu/web/lib/admin/admin-permissions';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Archive,
  ArchiveRestore,
  Trash2,
  toast,
  Badge,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@iconicedu/ui-web';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import { Avatar, AvatarFallback, AvatarImage } from '@iconicedu/ui-web/ui/avatar';
import { Eye, UsersRound } from 'lucide-react';
import { summarizeNames } from '@iconicedu/web/components/admin/admin-row-identity';
import { getLearningSpaceIcon } from '@iconicedu/ui-web/lib/icons';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';

import type { AdminChannelListRow } from '@iconicedu/shared-types';
import {
  channelAuditHref,
  channelEditHref,
  type ChannelViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';

type ChannelsTableProps = {
  /** Called after a row is archived, restored or deleted, so the list refetches. */
  onChanged?: () => void;
  /** The list view the rows come from; edit links return to it. */
  view?: ChannelViewId;
  rows: AdminChannelListRow[];
  orgSlug: string;
  /** The channel actions the caller may take; the rest are hidden. */
  actions?: ChannelActionPermissions;
};

function resolveDashboardBasePath(pathname: string | null): string {
  const firstSegment = pathname?.split('/').filter(Boolean)[0];
  if (!firstSegment) return '/';
  return `/${firstSegment}`;
}

function getChannelHref(row: AdminChannelListRow, dashboardBasePath: string) {
  const isLearningSpace =
    row.purpose === 'learning-space' || row.primary_entity_kind === 'learning_space';
  return isLearningSpace
    ? `${dashboardBasePath}/s/${row.id}`
    : `${dashboardBasePath}/c/${row.id}`;
}

function ChannelAvatar({ row }: { row: AdminChannelListRow }) {
  const isLearningSpace =
    row.purpose === 'learning-space' || row.primary_entity_kind === 'learning_space';
  const themeKey = row.ui_theme_key ?? null;
  const themeClass = themeKey ? `theme-${themeKey}` : '';

  if ((row.kind === 'dm' || row.kind === 'group_dm') && row.participantDetails?.length) {
    const first = row.participantDetails[0];
    const participantThemeClass = first.themeKey ? `theme-${first.themeKey}` : '';
    return (
      <Avatar className={`size-9 shrink-0 ${participantThemeClass}`}>
        {first.avatarUrl ? (
          <AvatarImage src={first.avatarUrl} alt={first.displayName} />
        ) : null}
        <AvatarFallback
          className={participantThemeClass ? 'theme-bg theme-fg text-sm' : 'text-sm'}
        >
          {(first.displayName?.[0] ?? '?').toUpperCase()}
        </AvatarFallback>
      </Avatar>
    );
  }

  const Icon = isLearningSpace ? getLearningSpaceIcon(row.icon_key) : null;
  const initial = (row.topic?.[0] ?? '?').toUpperCase();

  return (
    <div
      className={`flex size-9 shrink-0 items-center justify-center rounded-full border ${themeClass || 'border-border bg-muted text-muted-foreground'}`}
      style={
        themeKey
          ? {
              backgroundColor:
                'color-mix(in oklab, var(--theme-bg) 15%, var(--muted) 85%)',
              color: 'var(--theme-bg)',
              borderColor: 'color-mix(in oklab, var(--theme-bg) 25%, transparent 75%)',
            }
          : undefined
      }
    >
      {Icon ? (
        <Icon className="h-4.5 w-4.5" aria-hidden />
      ) : (
        <span className="text-sm font-semibold">{initial}</span>
      )}
    </div>
  );
}

const GENERIC_DM_TOPICS = new Set(['', 'direct message', 'group message', 'group dm']);

function isLearningSpaceChannel(row: AdminChannelListRow) {
  return row.purpose === 'learning-space' || row.primary_entity_kind === 'learning_space';
}

function isConversation(row: AdminChannelListRow) {
  return row.kind === 'dm' || row.kind === 'group_dm';
}

function participantNames(row: AdminChannelListRow) {
  return (row.participantDetails ?? []).map((p) => p.displayName);
}

/**
 * What a row is called. Direct and group messages usually carry a generic
 * topic ("Direct message"), so they are named after the people in them.
 */
function namedAfterMembers(row: AdminChannelListRow) {
  return (
    isConversation(row) &&
    GENERIC_DM_TOPICS.has((row.topic?.trim() ?? '').toLowerCase()) &&
    participantNames(row).length > 0
  );
}

export function channelTitle(row: AdminChannelListRow): string {
  const topic = row.topic?.trim() ?? '';
  if (namedAfterMembers(row)) {
    return summarizeNames(participantNames(row));
  }
  return topic || 'Untitled channel';
}

export function channelTypeLabel(row: AdminChannelListRow): string {
  if (row.kind === 'dm') return 'Direct message';
  if (row.kind === 'group_dm') return 'Group message';
  return isLearningSpaceChannel(row) ? 'Class channel' : 'Channel';
}

/** The line under a channel's title: its type, size and, unless the title already names them, its members. */
function ChannelMeta({ row }: { row: AdminChannelListRow }) {
  const names = participantNames(row);
  const titleNamesMembers = namedAfterMembers(row);
  const count = row.participantCount ?? names.length;
  return (
    <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      <span>
        {channelTypeLabel(row)}
        {count > 0 && ` · ${count} ${count === 1 ? 'member' : 'members'}`}
      </span>
      {!titleNamesMembers && names.length > 0 && (
        <span className="inline-flex min-w-0 items-center gap-1">
          <UsersRound className="size-3.5 shrink-0" aria-hidden />
          <span className="sr-only">Members:</span>
          <span className="truncate text-foreground/80">{summarizeNames(names)}</span>
        </span>
      )}
    </div>
  );
}

export function ChannelsTable({
  rows,
  orgSlug,
  view = 'all',
  onChanged,
  actions = ALL_ADMIN_ACTIONS.channels,
}: ChannelsTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const dashboardBasePath = React.useMemo(
    () => resolveDashboardBasePath(pathname),
    [pathname],
  );
  /** What was picked in a row's menu and waits for a yes. */
  const [confirming, setConfirming] = React.useState<{
    action: 'archive' | 'delete';
    row: AdminChannelListRow;
  } | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [archivingId, setArchivingId] = React.useState<string | null>(null);
  const [unarchivingId, setUnarchivingId] = React.useState<string | null>(null);

  const handleDelete = async (row: AdminChannelListRow) => {
    setDeletingId(row.id);
    try {
      const response = await fetch('/api/admin/channels/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: row.id }),
      });
      const payload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !payload.success) {
        toast.error(payload.message ?? 'Unable to delete channel.');
        return;
      }
      toast.success('Channel deleted.');
      onChanged?.();
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to delete channel.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleArchive = async (row: AdminChannelListRow) => {
    setArchivingId(row.id);
    try {
      const response = await fetch('/api/admin/channels/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: row.id }),
      });
      const payload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !payload.success) {
        toast.error(payload.message ?? 'Unable to archive channel.');
        return;
      }
      toast.success('Channel archived.');
      onChanged?.();
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to archive channel.');
    } finally {
      setArchivingId(null);
    }
  };

  const handleUnarchive = async (row: AdminChannelListRow) => {
    setUnarchivingId(row.id);
    try {
      const response = await fetch('/api/admin/channels/unarchive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: row.id }),
      });
      const payload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !payload.success) {
        toast.error(payload.message ?? 'Unable to unarchive channel.');
        return;
      }
      toast.success('Channel restored.');
      onChanged?.();
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Unable to unarchive channel.',
      );
    } finally {
      setUnarchivingId(null);
    }
  };

  if (!rows.length) {
    return (
      <p className="px-6 py-10 text-center text-sm text-muted-foreground">
        No channels found.
      </p>
    );
  }

  return (
    <>
      <Table className={ADMIN_TABLE_CLASS} aria-label="Channels">
        <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
          <TableRow>
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>Channel</TableHead>
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden sm:table-cell')}>
              Type
            </TableHead>
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id} className={cn(ADMIN_TABLE_ROW_CLASS, 'align-top')}>
              <TableCell className="py-3 pl-6">
                <div className="flex min-w-0 items-center gap-3">
                  <ChannelAvatar row={row} />
                  <div className="min-w-0 max-w-md">
                    <div className="flex min-w-0 items-center gap-2">
                      <Link
                        href={
                          // Staff read direct and group messages only through an audit.
                          isConversation(row)
                            ? actions.audit
                              ? channelAuditHref(orgSlug, row.id, view)
                              : channelEditHref(orgSlug, row.id, view)
                            : getChannelHref(row, dashboardBasePath)
                        }
                        className="truncate font-medium hover:underline"
                      >
                        {channelTitle(row)}
                      </Link>
                      {row.status === 'archived' && (
                        <Badge
                          variant="outline"
                          className="shrink-0 font-normal text-muted-foreground"
                        >
                          Archived
                        </Badge>
                      )}
                    </div>
                    <ChannelMeta row={row} />
                  </div>
                </div>
              </TableCell>
              <TableCell className="hidden py-3 text-muted-foreground sm:table-cell">
                {channelTypeLabel(row)}
              </TableCell>
              <TableCell className="py-3 pr-6">
                <div className="flex items-center justify-end gap-1">
                  <AdminRowActions
                    name={channelTitle(row)}
                    editTitle="Edit channel"
                    onEdit={
                      actions.update
                        ? () => router.push(channelEditHref(orgSlug, row.id, view))
                        : undefined
                    }
                    pending={
                      archivingId === row.id ||
                      unarchivingId === row.id ||
                      deletingId === row.id
                    }
                  >
                    {actions.audit || actions.archive ? (
                      <>
                        {actions.audit ? (
                          <DropdownMenuItem asChild>
                            <Link href={channelAuditHref(orgSlug, row.id, view)}>
                              <Eye className="size-4" />
                              Audit messages
                            </Link>
                          </DropdownMenuItem>
                        ) : null}
                        {actions.audit && actions.archive ? (
                          <DropdownMenuSeparator />
                        ) : null}
                        {actions.archive ? (
                          <>
                            {row.status === 'archived' ? (
                              <DropdownMenuItem onSelect={() => handleUnarchive(row)}>
                                <ArchiveRestore className="size-4" />
                                Unarchive
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                onSelect={() => setConfirming({ action: 'archive', row })}
                              >
                                <Archive className="size-4" />
                                Archive
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setConfirming({ action: 'delete', row })}
                            >
                              <Trash2 className="size-4" />
                              Delete
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </AdminRowActions>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <AlertDialog
        open={Boolean(confirming)}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
      >
        {confirming ? (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {confirming.action === 'archive' ? 'Archive' : 'Delete'}{' '}
                {channelTitle(confirming.row)}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                {confirming.action === 'archive'
                  ? 'Nobody can post in it until you unarchive it. Its messages are kept.'
                  : 'This will permanently remove the channel and its messages.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant={confirming.action === 'delete' ? 'destructive' : 'default'}
                onClick={() =>
                  void (confirming.action === 'archive' ? handleArchive : handleDelete)(
                    confirming.row,
                  )
                }
              >
                {confirming.action === 'archive' ? 'Archive' : 'Delete'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        ) : null}
      </AlertDialog>
    </>
  );
}
