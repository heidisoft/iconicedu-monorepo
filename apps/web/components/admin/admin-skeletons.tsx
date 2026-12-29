import type { ReactNode } from 'react';
import { Skeleton, TableCell, TableRow } from '@iconicedu/ui-web';
import { USER_SETTINGS_CARD_CLASS } from '@iconicedu/ui-web/components/sidebar/user-settings/user-settings.theme';
import { cn } from '@iconicedu/ui-web/lib/utils';

/*
 * Loading placeholders shaped like the admin page template, so a page keeps its
 * frame while data loads instead of flashing a spinner. Server-safe: no hooks.
 */

/** Announces the wait to screen readers; the shapes inside are decorative. */
export function LoadingRegion({
  label = 'Loading…',
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      className={cn('flex min-w-0 flex-col', className)}
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden className="contents">
        {children}
      </div>
    </div>
  );
}

/** Stands in for `AdminPageHeading`. */
export function AdminHeadingSkeleton({
  back = false,
  actions = false,
}: {
  back?: boolean;
  actions?: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      {back && <Skeleton className="h-4 w-24 rounded-md" />}
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Skeleton className="size-12 shrink-0 rounded-2xl" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-8 w-56 max-w-full rounded-lg" />
            <Skeleton className="h-4 w-80 max-w-full rounded-md" />
          </div>
        </div>
        {actions && <Skeleton className="h-9 w-28 shrink-0 rounded-full" />}
      </div>
    </div>
  );
}

/** Stands in for an area's side menu when the page can't render the real one. */
export function AdminSideMenuSkeleton() {
  return (
    <div className="hidden flex-col gap-6 lg:flex">
      {[3, 2].map((count, group) => (
        <div key={group} className="flex flex-col gap-2">
          <Skeleton className="mb-1 h-3 w-20 rounded-md" />
          {Array.from({ length: count }).map((_, item) => (
            <Skeleton key={item} className="h-8 w-full rounded-lg" />
          ))}
        </div>
      ))}
    </div>
  );
}

function RowSkeleton({ columns }: { columns: number }) {
  return (
    <div className="flex items-center gap-4 border-b px-6 py-3.5 last:border-b-0">
      <Skeleton className="size-9 shrink-0 rounded-full" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Skeleton className="h-4 w-48 max-w-full rounded-md" />
        <Skeleton className="h-3 w-72 max-w-full rounded-md" />
      </div>
      {Array.from({ length: Math.max(0, columns - 2) }).map((_, index) => (
        <Skeleton
          key={index}
          className={cn(
            'h-4 w-20 shrink-0 rounded-md',
            index === 0 ? 'hidden sm:block' : 'hidden md:block',
          )}
        />
      ))}
      <Skeleton className="h-7 w-16 shrink-0 rounded-md" />
    </div>
  );
}

/** A list card: title and toolbar, column header, rows. */
export function AdminListSkeleton({
  rows = 6,
  columns = 4,
}: {
  rows?: number;
  columns?: number;
}) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-3 border-b bg-muted/30 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
        <Skeleton className="h-4 w-32 rounded-md" />
        <div className="flex gap-2">
          <Skeleton className="h-9 w-64 max-w-full rounded-lg" />
          <Skeleton className="h-9 w-24 rounded-lg" />
        </div>
      </div>
      <div className="border-b px-6 py-3">
        <Skeleton className="h-3 w-24 rounded-md" />
      </div>
      {Array.from({ length: rows }).map((_, index) => (
        <RowSkeleton key={index} columns={columns} />
      ))}
    </div>
  );
}

/**
 * Skeleton rows inside a real table, for a list's first load: the header and
 * toolbar stay usable while the rows arrive.
 */
export function AdminTableRowsSkeleton({
  rows = 6,
  columns,
  label = 'Loading rows…',
}: {
  rows?: number;
  columns: number;
  label?: string;
}) {
  return (
    <>
      {Array.from({ length: rows }).map((_, index) => (
        <TableRow
          key={index}
          aria-hidden={index > 0 || undefined}
          className="hover:bg-transparent"
        >
          <TableCell className="py-3.5 pl-6">
            {index === 0 && (
              <span role="status" className="sr-only">
                {label}
              </span>
            )}
            <div aria-hidden className="flex items-center gap-3">
              <Skeleton className="size-9 shrink-0 rounded-full" />
              <div className="flex min-w-0 flex-col gap-1.5">
                <Skeleton className="h-4 w-44 rounded-md" />
                <Skeleton className="h-3 w-60 rounded-md" />
              </div>
            </div>
          </TableCell>
          {Array.from({ length: columns - 1 }).map((_, cell) => (
            <TableCell
              key={cell}
              aria-hidden
              className={cn('py-3.5', cell === columns - 2 && 'pr-6')}
            >
              <Skeleton
                className={cn(
                  'h-4 rounded-md',
                  cell === columns - 2 ? 'ml-auto w-16' : 'w-24',
                )}
              />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

/** Where a column drops out on narrower screens, as the real tables scroll. */
function tableColumnClass(index: number) {
  if (index < 2) return undefined;
  return index === 2 ? 'hidden sm:block' : 'hidden lg:block';
}

/** A data table: optional toolbar, column names, then plain text rows. */
export function AdminTableSkeleton({
  rows = 6,
  columns = 4,
  toolbar = true,
}: {
  rows?: number;
  columns?: number;
  toolbar?: boolean;
}) {
  const cells = Array.from({ length: columns });
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      {toolbar && (
        <div className="flex items-center justify-between gap-3 border-b bg-muted/30 px-6 py-4">
          <Skeleton className="h-9 w-64 max-w-full rounded-lg" />
          <Skeleton className="hidden h-9 w-24 rounded-lg sm:block" />
        </div>
      )}
      {Array.from({ length: rows + 1 }).map((_, row) => (
        <div
          key={row}
          className={cn(
            'flex items-center gap-6 border-b px-6 last:border-b-0',
            row === 0 ? 'py-3' : 'py-4',
          )}
        >
          {cells.map((_, column) => (
            <div key={column} className={cn('min-w-0 flex-1', tableColumnClass(column))}>
              <Skeleton
                className={cn(
                  'max-w-full rounded-md',
                  row === 0 ? 'h-3 w-16' : 'h-4',
                  row > 0 && (column === 0 ? 'w-36' : 'w-20'),
                )}
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Amounts in tiles, three across, for the billing overview. */
export function AdminStatsSkeleton({ tiles = 6 }: { tiles?: number }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {Array.from({ length: tiles }).map((_, index) => (
        <div
          key={index}
          className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5"
        >
          <Skeleton className="h-4 w-28 max-w-full rounded-md" />
          <Skeleton className="h-7 w-24 max-w-full rounded-lg" />
        </div>
      ))}
    </div>
  );
}

/** Linked summary cards, such as one per background job. */
export function AdminTilesSkeleton({ tiles = 6 }: { tiles?: number }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: tiles }).map((_, index) => (
        <div key={index} className="flex flex-col gap-3 rounded-xl border bg-card p-5">
          <Skeleton className="h-4 w-32 max-w-full rounded-md" />
          <Skeleton className="h-3 w-full rounded-md" />
          <Skeleton className="h-2 w-full rounded-full" />
          <div className="flex justify-between gap-4">
            <Skeleton className="h-3 w-16 rounded-md" />
            <Skeleton className="h-3 w-28 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A settings card: each row names a rule and has its control on the right. */
export function AdminSettingRowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className={cn(USER_SETTINGS_CARD_CLASS, 'divide-y p-0')}>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center justify-between gap-6 p-4 sm:p-5">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-40 max-w-full rounded-md" />
            <Skeleton className="h-3 w-80 max-w-full rounded-md" />
          </div>
          <Skeleton className="h-6 w-11 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** A card of label-and-input pairs. */
export function AdminFieldsCardSkeleton({ fields = 4 }: { fields?: number }) {
  return (
    <div className={cn(USER_SETTINGS_CARD_CLASS, 'flex flex-col gap-5 p-4 sm:p-5')}>
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-4 w-36 rounded-md" />
        <Skeleton className="h-3 w-64 max-w-full rounded-md" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: fields }).map((_, index) => (
          <div key={index} className="flex flex-col gap-2">
            <Skeleton className="h-3.5 w-24 rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** An editor: optional profile header, the section tab bar and field cards. */
export function AdminEditorSkeleton({
  tabs = 5,
  header = false,
}: {
  tabs?: number;
  header?: boolean;
}) {
  return (
    <div className="flex flex-col gap-6">
      {header && (
        <div className="flex items-center gap-3">
          <Skeleton className="size-11 shrink-0 rounded-full" />
          <div className="flex flex-col gap-2">
            <Skeleton className="h-7 w-48 rounded-lg" />
            <Skeleton className="h-3.5 w-72 max-w-full rounded-md" />
          </div>
        </div>
      )}
      <div className="flex gap-4 overflow-hidden border-b border-border/60 pb-3">
        {Array.from({ length: tabs }).map((_, index) => (
          <Skeleton key={index} className="h-5 w-24 shrink-0 rounded-md" />
        ))}
      </div>
      <AdminFieldsCardSkeleton fields={4} />
      <AdminFieldsCardSkeleton fields={2} />
    </div>
  );
}

/** A dashboard of stat tiles over a list, for overview pages. */
export function AdminOverviewSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="rounded-xl border bg-card px-5 pt-4 pb-5">
            <Skeleton className="h-4 w-24 rounded-md" />
            <Skeleton className="mt-3 h-8 w-16 rounded-lg" />
            <Skeleton className="mt-3 h-3 w-32 rounded-md" />
          </div>
        ))}
      </div>
      <AdminListSkeleton rows={4} />
    </div>
  );
}

/**
 * A thin bar across the top of a list card while it fetches. Pair it with
 * `AdminRowsSkeleton` on the first load and with dimmed rows on a refresh,
 * so rows already on screen stay readable.
 */
export function AdminLoadingBar({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden bg-primary/10"
    >
      <div className="h-full w-1/3 animate-pulse bg-primary" />
    </div>
  );
}

/** Placeholder rows for a list card's body on its first load. */
export function AdminRowsSkeleton({
  rows = 5,
  columns = 4,
}: {
  rows?: number;
  columns?: number;
}) {
  return (
    <div aria-hidden>
      {Array.from({ length: rows }).map((_, index) => (
        <RowSkeleton key={index} columns={columns} />
      ))}
    </div>
  );
}

/** Classes for a list body that is refreshing: dimmed and not clickable. */
export const ADMIN_LIST_REFRESHING_CLASS = 'pointer-events-none opacity-60';
