'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { School, UserCheck, Users } from 'lucide-react';
import type {
  StaffAssignedWorkVM,
  StaffAssignmentRole,
  StaffAssignmentTarget,
} from '@iconicedu/shared-types';
import {
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenuItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import { AdminFilterBar } from '@iconicedu/web/components/admin/admin-filter-bar';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { DedicatedStaffEditor } from '@iconicedu/web/components/admin/dedicated-staff-editor';

type Kind = 'family' | 'classroom';

type Item = {
  key: string;
  kind: Kind;
  name: string;
  detail: string | null;
  role: StaffAssignmentRole;
  href: string;
  target: StaffAssignmentTarget;
};

const KIND_LABEL: Record<Kind, string> = { family: 'Family', classroom: 'Classroom' };

/** Families and classrooms in one list, leads first, then by name. */
export function looksAfterItems(work: StaffAssignedWorkVM, orgSlug: string): Item[] {
  const admin = `/${orgSlug}/admin`;
  const items: Item[] = [
    ...(work.families ?? []).map((family) => ({
      key: `family:${family.familyId}`,
      kind: 'family' as const,
      name: family.displayName,
      detail: family.guardians.map((guardian) => guardian.displayName).join(', ') || null,
      role: family.role,
      href: `${admin}/users/families/${encodeURIComponent(family.familyId)}`,
      target: { familyId: family.familyId },
    })),
    ...(work.classrooms ?? []).map((classroom) => ({
      key: `classroom:${classroom.learningSpaceId}`,
      kind: 'classroom' as const,
      name: classroom.title,
      detail:
        [
          classroom.subject,
          // Looked after through a staff team (ADR-036), not assigned directly.
          classroom.teams.length ? `Through ${classroom.teams.join(', ')}` : null,
        ]
          .filter(Boolean)
          .join(' · ') || null,
      role: classroom.role,
      href: `${admin}/classrooms/${encodeURIComponent(classroom.learningSpaceId)}`,
      target: { learningSpaceId: classroom.learningSpaceId },
    })),
  ];
  return items.sort(
    (a, b) =>
      Number(b.role === 'lead') - Number(a.role === 'lead') ||
      a.name.localeCompare(b.name),
  );
}

/**
 * What a staff member looks after (ADR-040 §5): families and classrooms in one table, each
 * with their role there and, for staff who assign, the change from §1. A list the reader's
 * role doesn't show is left out.
 */
export function LooksAfterTable({
  work,
  orgId,
  orgSlug,
}: {
  work: StaffAssignedWorkVM;
  orgId: string;
  orgSlug: string;
}) {
  const router = useRouter();
  const [search, setSearch] = React.useState('');
  const [kind, setKind] = React.useState<'all' | Kind>('all');
  const [changing, setChanging] = React.useState<Item | null>(null);
  const all = looksAfterItems(work, orgSlug);
  const query = search.trim().toLowerCase();
  const items = all.filter(
    (item) =>
      (kind === 'all' || item.kind === kind) &&
      (!query ||
        item.name.toLowerCase().includes(query) ||
        (item.detail ?? '').toLowerCase().includes(query)),
  );
  const leads = all.filter((item) => item.role === 'lead').length;

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-3 border-b bg-muted/30 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
        <h3 className="shrink-0 text-sm font-semibold">
          Looks after ({all.length}){' '}
          <span className="font-normal text-muted-foreground">· {leads} as lead</span>
        </h3>
        <AdminFilterBar
          embedded
          layout="toolbar"
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search families and classrooms…"
          onClear={() => {
            setSearch('');
            setKind('all');
          }}
          canClear={Boolean(search) || kind !== 'all'}
          filterGroups={[
            {
              label: 'Show',
              value: kind,
              options: [
                { value: 'all', label: 'All' },
                ...(work.families ? [{ value: 'family', label: 'Families' }] : []),
                ...(work.classrooms ? [{ value: 'classroom', label: 'Classrooms' }] : []),
              ],
              onChange: (value: string) => setKind(value as 'all' | Kind),
            },
          ]}
        />
      </div>
      {items.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">
          {all.length ? 'Nothing matches.' : 'Nothing to look after yet.'}
        </p>
      ) : (
        <Table aria-label="Looks after" className={ADMIN_TABLE_CLASS}>
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>Name</TableHead>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden sm:table-cell')}>
                Kind
              </TableHead>
              <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Role</TableHead>
              {work.canAssign ? (
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => {
              const Icon = item.kind === 'family' ? Users : School;
              return (
                <TableRow key={item.key} className={ADMIN_TABLE_ROW_CLASS}>
                  <TableCell className="py-3 pl-6">
                    <div className="flex items-center gap-3">
                      <div className="flex size-8 shrink-0 items-center justify-center rounded-full border bg-muted text-muted-foreground">
                        <Icon className="size-4" aria-hidden />
                      </div>
                      <div className="min-w-0">
                        <Link href={item.href} className="font-medium hover:underline">
                          {item.name}
                        </Link>
                        {item.detail ? (
                          <p className="max-w-md truncate text-xs text-muted-foreground">
                            {item.detail}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground sm:table-cell">
                    {KIND_LABEL[item.kind]}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={item.role === 'lead' ? 'secondary' : 'outline'}
                      className="font-normal"
                    >
                      {item.role === 'lead' ? 'Lead' : 'Team'}
                    </Badge>
                  </TableCell>
                  {work.canAssign ? (
                    <TableCell className="pr-6">
                      <AdminRowActions name={item.name}>
                        <DropdownMenuItem onSelect={() => setChanging(item)}>
                          <UserCheck className="size-4" />
                          Change lead and team
                        </DropdownMenuItem>
                      </AdminRowActions>
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <Dialog
        open={changing !== null}
        onOpenChange={(open) => {
          if (!open) setChanging(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Dedicated staff</DialogTitle>
            <DialogDescription>{changing?.name}</DialogDescription>
          </DialogHeader>
          {changing ? (
            <DedicatedStaffEditor
              key={changing.key}
              orgId={orgId}
              target={changing.target}
              teamsHref={`/${orgSlug}/admin/users/teams`}
              onSaved={() => {
                setChanging(null);
                router.refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
