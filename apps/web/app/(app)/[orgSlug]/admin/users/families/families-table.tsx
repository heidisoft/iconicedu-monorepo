'use client';

import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { Avatar, AvatarFallback, AvatarImage } from '@iconicedu/ui-web/ui/avatar';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { UserCheck, Users } from 'lucide-react';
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
  /** Shows each family's lead, with a button that opens its dedicated staff. */
  onOpenStaff?: (family: AdminFamilyRow) => void;
};

function getInitials(name: string) {
  return (name.trim()[0] ?? '?').toUpperCase();
}

function Member({ participant }: { participant: AdminFamilyParticipant }) {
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
        <Member key={person.id} participant={person} />
      ))}
    </div>
  );
}

export function FamiliesTable({ rows, onOpenStaff }: FamiliesTableProps) {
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
          {onOpenStaff ? (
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
                <span className="font-medium">{row.displayName}</span>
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
            {onOpenStaff ? (
              <TableCell className="py-3 pr-6 text-right">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Dedicated staff of ${row.displayName}`}
                  onClick={() => onOpenStaff(row)}
                >
                  <UserCheck className="size-4" aria-hidden />
                  <span className="hidden sm:inline">Staff</span>
                </Button>
              </TableCell>
            ) : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
