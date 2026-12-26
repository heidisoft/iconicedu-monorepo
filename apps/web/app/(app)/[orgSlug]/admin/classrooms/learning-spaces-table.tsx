'use client';

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Clock3, GraduationCap, UsersRound } from 'lucide-react';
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
import { StaffLeadCell } from '@iconicedu/web/components/admin/staff-lead-cell';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import { summarizeNames } from '@iconicedu/web/components/admin/admin-row-identity';
import { ThemedIconBadge } from '@iconicedu/ui-web/components/shared/themed-icon';
import { getLearningSpaceIcon } from '@iconicedu/ui-web/lib/icons';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';

import type { AdminLearningSpaceRow } from '@iconicedu/web/lib/admin/learning-spaces';
import {
  classroomEditHref,
  type ClassroomViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classroom-views';
import {
  ALL_CLASSROOM_ACTIONS,
  type ClassroomActionPermissions,
} from '@iconicedu/web/lib/admin/admin-permissions';

const SCHEDULE_COLLAPSED_LIMIT = 2;

type LearningSpacesTableProps = {
  /** Called after a row is archived, restored or deleted, so the list refetches. */
  onChanged?: () => void;
  /** The list view the rows come from; edit links return to it. */
  view?: ClassroomViewId;
  rows: AdminLearningSpaceRow[];
  orgSlug: string;
  /** The classroom actions the caller may take; the rest are hidden. */
  actions?: ClassroomActionPermissions;
  /** Adds a column with each classroom's lead. */
  showStaff?: boolean;
};

const STATUS_BADGES: Record<string, { label: string; className: string }> = {
  paused: { label: 'Paused', className: 'border-warning/30 bg-warning/10 text-warning' },
  archived: { label: 'Archived', className: 'text-muted-foreground' },
};

const KIND_LABELS: Record<string, string> = {
  one_on_one: '1:1',
  small_group: 'Small group',
  large_class: 'Large class',
};

type Participant = AdminLearningSpaceRow['participantDetails'][number];

function namesOf(participants: Participant[], kinds: string[]) {
  return participants.filter((p) => kinds.includes(p.kind)).map((p) => p.displayName);
}

/**
 * The line under a classroom's title that tells look-alike classrooms apart:
 * subject and size, then who learns (students, or parents when no student is
 * listed) and who teaches.
 */
function ClassroomMeta({ row }: { row: AdminLearningSpaceRow }) {
  const learners = namesOf(row.participantDetails, ['child']);
  const shownLearners = learners.length
    ? learners
    : namesOf(row.participantDetails, ['guardian']);
  const tutors = namesOf(row.participantDetails, ['educator']);
  const facts = [row.subject, KIND_LABELS[row.kind]].filter(Boolean).join(' · ');

  return (
    <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      {facts && <span className="truncate">{facts}</span>}
      {shownLearners.length > 0 && (
        <span className="inline-flex min-w-0 items-center gap-1">
          <UsersRound className="size-3.5 shrink-0" aria-hidden />
          <span className="sr-only">{learners.length ? 'Students:' : 'Parents:'}</span>
          <span className="truncate text-foreground/80">
            {summarizeNames(shownLearners)}
          </span>
        </span>
      )}
      {tutors.length > 0 && (
        <span className="inline-flex min-w-0 items-center gap-1">
          <GraduationCap className="size-3.5 shrink-0" aria-hidden />
          <span className="sr-only">Tutors:</span>
          <span className="truncate">{summarizeNames(tutors)}</span>
        </span>
      )}
    </div>
  );
}

function ScheduleChip({ summary }: { summary: string }) {
  const parts = summary
    .split(' · ')
    .map((p) => p.trim())
    .filter(Boolean);
  const label = parts.slice(0, -1).join(' · ') || summary;
  const time = parts.length > 1 ? parts[parts.length - 1] : null;

  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <Clock3 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span>{label}</span>
      {time && <span className="text-muted-foreground">· {time}</span>}
    </span>
  );
}

function ScheduleList({ row }: { row: AdminLearningSpaceRow }) {
  const [expanded, setExpanded] = React.useState(false);

  if (!row.scheduleItems?.length) {
    return <span className="text-xs text-muted-foreground">No schedule</span>;
  }

  const visible = expanded
    ? row.scheduleItems
    : row.scheduleItems.slice(0, SCHEDULE_COLLAPSED_LIMIT);
  const overflow = row.scheduleItems.length - SCHEDULE_COLLAPSED_LIMIT;

  return (
    <div className="flex flex-col items-start gap-1">
      {visible.map((item, i) => (
        <ScheduleChip key={i} summary={item.summary} />
      ))}
      {!expanded && overflow > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="text-xs text-muted-foreground hover:text-foreground underline-offset-2 hover:underline transition-colors"
        >
          +{overflow} more
        </button>
      )}
      {expanded && overflow > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="text-xs text-muted-foreground hover:text-foreground underline-offset-2 hover:underline transition-colors"
        >
          Show less
        </button>
      )}
    </div>
  );
}

export function LearningSpacesTable({
  rows,
  orgSlug,
  view = 'all',
  onChanged,
  actions = ALL_CLASSROOM_ACTIONS,
  showStaff = false,
}: LearningSpacesTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const dashboardBasePath = React.useMemo(() => {
    const firstSegment = pathname?.split('/').filter(Boolean)[0];
    if (!firstSegment) return '/';
    return `/${firstSegment}`;
  }, [pathname]);

  const [confirmDeleteRow, setConfirmDeleteRow] =
    React.useState<AdminLearningSpaceRow | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [archivingId, setArchivingId] = React.useState<string | null>(null);
  const [unarchivingId, setUnarchivingId] = React.useState<string | null>(null);

  const handleDelete = async (row: AdminLearningSpaceRow) => {
    setDeletingId(row.id);
    try {
      const response = await fetch('/api/admin/spaces/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ learningSpaceId: row.id }),
      });
      const payload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !payload.success) {
        toast.error(payload.message ?? 'Unable to delete classroom.');
        return;
      }
      toast.success('Classroom deleted. It can be restored for 30 days.');
      onChanged?.();
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to delete classroom.');
    } finally {
      setDeletingId(null);
      setConfirmDeleteRow(null);
    }
  };

  const handleArchive = async (row: AdminLearningSpaceRow) => {
    setArchivingId(row.id);
    try {
      const response = await fetch('/api/admin/spaces/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ learningSpaceId: row.id }),
      });
      const payload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !payload.success) {
        toast.error(payload.message ?? 'Unable to archive classroom.');
        return;
      }
      toast.success('Classroom archived.');
      onChanged?.();
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Unable to archive classroom.',
      );
    } finally {
      setArchivingId(null);
    }
  };

  const handleUnarchive = async (row: AdminLearningSpaceRow) => {
    setUnarchivingId(row.id);
    try {
      const response = await fetch('/api/admin/spaces/unarchive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ learningSpaceId: row.id }),
      });
      const payload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !payload.success) {
        toast.error(payload.message ?? 'Unable to unarchive classroom.');
        return;
      }
      toast.success('Classroom restored.');
      onChanged?.();
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Unable to unarchive classroom.',
      );
    } finally {
      setUnarchivingId(null);
    }
  };

  if (!rows.length) {
    return (
      <p className="px-6 py-10 text-center text-sm text-muted-foreground">
        No classrooms found.
      </p>
    );
  }

  return (
    <>
      <Table className={ADMIN_TABLE_CLASS} aria-label="Classrooms">
        <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
          <TableRow>
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
              Classroom
            </TableHead>
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden md:table-cell')}>
              Schedule
            </TableHead>
            {showStaff ? (
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden sm:table-cell')}>
                Lead
              </TableHead>
            ) : null}
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const TitleIcon = getLearningSpaceIcon(row.icon_key);
            return (
              <TableRow key={row.id} className={cn(ADMIN_TABLE_ROW_CLASS, 'align-top')}>
                <TableCell className="py-3 pl-6">
                  <div className="flex min-w-0 items-center gap-3">
                    <ThemedIconBadge
                      icon={TitleIcon}
                      themeKey={row.themeKey ?? null}
                      size="md"
                    />
                    <div className="min-w-0 max-w-md">
                      <div className="flex min-w-0 items-center gap-2">
                        {row.primaryChannelId ? (
                          <Link
                            href={`${dashboardBasePath}/s/${row.primaryChannelId}`}
                            className="truncate font-medium hover:underline"
                          >
                            {row.title}
                          </Link>
                        ) : (
                          <span className="truncate font-medium">{row.title}</span>
                        )}
                        {STATUS_BADGES[row.status] && (
                          <Badge
                            variant="outline"
                            className={cn(
                              'shrink-0 font-normal',
                              STATUS_BADGES[row.status].className,
                            )}
                          >
                            {STATUS_BADGES[row.status].label}
                          </Badge>
                        )}
                      </div>
                      <ClassroomMeta row={row} />
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden py-3 md:table-cell">
                  <ScheduleList row={row} />
                </TableCell>
                {showStaff ? (
                  <TableCell className="hidden py-3 sm:table-cell">
                    <StaffLeadCell staff={row.staff} />
                  </TableCell>
                ) : null}
                <TableCell className="py-3 pr-6">
                  <AdminRowActions
                    name={row.title}
                    editTitle="Edit classroom"
                    onEdit={
                      actions.update
                        ? () => router.push(classroomEditHref(orgSlug, row.id, view))
                        : undefined
                    }
                    pending={
                      archivingId === row.id ||
                      unarchivingId === row.id ||
                      deletingId === row.id
                    }
                  >
                    {actions.archive ? (
                      <>
                        {row.status === 'archived' ? (
                          <DropdownMenuItem onSelect={() => handleUnarchive(row)}>
                            <ArchiveRestore className="size-4" />
                            Unarchive
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onSelect={() => handleArchive(row)}>
                            <Archive className="size-4" />
                            Archive
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => setConfirmDeleteRow(row)}
                        >
                          <Trash2 className="size-4" />
                          Delete
                        </DropdownMenuItem>
                      </>
                    ) : null}
                  </AdminRowActions>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <AlertDialog
        open={Boolean(confirmDeleteRow)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteRow(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete classroom?</AlertDialogTitle>
            <AlertDialogDescription>
              The classroom is archived and removed from everyone&apos;s lists: members
              lose access, tutor direct messages for this class close, and upcoming
              reminders are canceled. Attendance, session summaries, and other reports are
              kept. You can restore it for 30 days.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(deletingId)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmDeleteRow) void handleDelete(confirmDeleteRow);
              }}
              disabled={Boolean(deletingId)}
            >
              {deletingId ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
