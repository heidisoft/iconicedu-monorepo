'use client';

import {
  Archive,
  ArchiveRestore,
  Badge,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { Avatar, AvatarFallback, AvatarImage } from '@iconicedu/ui-web/ui/avatar';
import { cn } from '@iconicedu/ui-web/lib/utils';
import Link from 'next/link';
import { UserCheck, Users } from 'lucide-react';
import { formatCalendarDay } from '@iconicedu/utils';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import type {
  AdminFamilyRow,
  AdminFamilyParticipant,
} from '@iconicedu/web/lib/admin/families';

import { StaffLeadCell } from '@iconicedu/web/components/admin/staff-lead-cell';

type FamiliesTableProps = {
  rows: AdminFamilyRow[];
  /** Each family's own page (ADR-040 §1): its name links there. */
  familyHref?: (family: AdminFamilyRow) => string;
  /** Shows each family's lead, and offers its dedicated staff in the row menu. */
  onOpenStaff?: (family: AdminFamilyRow) => void;
  /** Renames a family the reader may update (ADR-040 §1). */
  onRename?: (family: AdminFamilyRow) => void;
  /** Archives an active family, or restores an archived one, when the reader may. */
  onArchive?: (family: AdminFamilyRow) => void;
  onRestore?: (family: AdminFamilyRow) => void;
  /** The family whose action is running: its menu shows a spinner. */
  pendingFamilyId?: string | null;
};

function hasRowActions(
  row: AdminFamilyRow,
  { onOpenStaff, onRename, onArchive, onRestore }: FamiliesTableProps,
) {
  return Boolean(
    (onRename && row.actions?.rename) ||
    (onOpenStaff && !row.archivedAt) ||
    (row.actions?.archive && (row.archivedAt ? onRestore : onArchive)),
  );
}

function getInitials(name: string) {
  return (name.trim()[0] ?? '?').toUpperCase();
}

/** A guardian or child: avatar and name. */
export function FamilyMember({ participant }: { participant: AdminFamilyParticipant }) {
  const name = participant.name ?? participant.label;
  const themeClass = participant.themeKey ? `theme-${participant.themeKey}` : '';

  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-sm">
      <Avatar className={`size-5 shrink-0 ${themeClass}`}>
        {participant.avatarUrl ? (
          <AvatarImage src={participant.avatarUrl} alt={name} />
        ) : null}
        <AvatarFallback className={themeClass ? 'theme-bg theme-fg' : ''}>
          {getInitials(name)}
        </AvatarFallback>
      </Avatar>
      <span className="max-w-36 truncate">{name}</span>
    </span>
  );
}

function Members({ people }: { people: AdminFamilyParticipant[] }) {
  if (!people.length) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex flex-col gap-1">
      {people.map((person) => (
        <FamilyMember key={person.id} participant={person} />
      ))}
    </div>
  );
}

export function FamiliesTable(props: FamiliesTableProps) {
  const {
    rows,
    familyHref,
    onOpenStaff,
    onRename,
    onArchive,
    onRestore,
    pendingFamilyId,
  } = props;
  const withActions = rows.some((row) => hasRowActions(row, props));
  if (!rows.length) {
    return (
      <p className="px-6 py-10 text-center text-sm text-muted-foreground">
        No families found.
      </p>
    );
  }

  return (
    <Table className={ADMIN_TABLE_CLASS} aria-label="Families">
      <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
        <TableRow>
          <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>Family</TableHead>
          <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Guardians</TableHead>
          <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden md:table-cell')}>
            Children
          </TableHead>
          <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden sm:table-cell')}>
            Members
          </TableHead>
          {onOpenStaff ? (
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden sm:table-cell')}>
              Lead
            </TableHead>
          ) : null}
          <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden lg:table-cell pr-6')}>
            Pending invites
          </TableHead>
          {withActions ? (
            <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6')}>
              <span className="sr-only">Actions</span>
            </TableHead>
          ) : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.familyId} className={cn(ADMIN_TABLE_ROW_CLASS, 'align-top')}>
            <TableCell className="py-3 pl-6">
              <div className="flex items-center gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
                  <Users className="size-4" aria-hidden />
                </div>
                <div className="flex min-w-0 flex-col">
                  {familyHref ? (
                    <Link
                      href={familyHref(row)}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {row.displayName}
                    </Link>
                  ) : (
                    <span className="font-medium">{row.displayName}</span>
                  )}
                  {row.archivedAt ? (
                    <span className="text-xs text-muted-foreground">
                      Archived {formatCalendarDay(row.archivedAt.slice(0, 10))}
                    </span>
                  ) : null}
                </div>
              </div>
            </TableCell>
            <TableCell className="py-3">
              <Members people={row.guardians} />
            </TableCell>
            <TableCell className="hidden py-3 md:table-cell">
              <Members people={row.children} />
            </TableCell>
            <TableCell className="hidden py-3 text-muted-foreground sm:table-cell">
              {row.familyLinkCount}
            </TableCell>
            {onOpenStaff ? (
              <TableCell className="hidden py-3 sm:table-cell">
                <StaffLeadCell staff={row.staff} />
              </TableCell>
            ) : null}
            <TableCell className="hidden py-3 pr-6 lg:table-cell">
              {row.pendingInvites.length ? (
                <div className="flex flex-col gap-1">
                  {row.pendingInvites.map((invite) => (
                    <div key={invite.id} className="flex items-center gap-1.5">
                      <span className="max-w-44 truncate text-xs text-muted-foreground">
                        {invite.invitedEmail ?? invite.invitedPhone ?? 'Invited'}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn(
                          'px-2 text-[11px] capitalize',
                          invite.status === 'pending' &&
                            'border-warning/30 bg-warning/10 text-warning',
                        )}
                      >
                        {invite.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
            {withActions ? (
              <TableCell className="py-3 pr-6 text-right">
                {hasRowActions(row, props) ? (
                  <AdminRowActions
                    name={row.displayName}
                    editTitle="Rename family"
                    onEdit={
                      onRename && row.actions?.rename ? () => onRename(row) : undefined
                    }
                    pending={pendingFamilyId === row.familyId}
                  >
                    {(onOpenStaff && !row.archivedAt) || row.actions?.archive ? (
                      <>
                        {onOpenStaff && !row.archivedAt ? (
                          <DropdownMenuItem onSelect={() => onOpenStaff(row)}>
                            <UserCheck className="size-4" />
                            Change lead and team
                          </DropdownMenuItem>
                        ) : null}
                        {row.actions?.archive && row.archivedAt && onRestore ? (
                          <DropdownMenuItem onSelect={() => onRestore(row)}>
                            <ArchiveRestore className="size-4" />
                            Restore
                          </DropdownMenuItem>
                        ) : null}
                        {row.actions?.archive && !row.archivedAt && onArchive ? (
                          <>
                            {onOpenStaff ? <DropdownMenuSeparator /> : null}
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => onArchive(row)}
                            >
                              <Archive className="size-4" />
                              Archive
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </AdminRowActions>
                ) : null}
              </TableCell>
            ) : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
