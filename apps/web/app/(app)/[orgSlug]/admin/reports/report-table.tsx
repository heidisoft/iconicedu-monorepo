'use client';

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download } from 'lucide-react';
import type { ReportCell, ReportTableVM } from '@iconicedu/shared-types';
import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { AdminTableCard } from '@iconicedu/web/components/admin/admin-table-card';

import { formatValue } from './report-format';

const FIRST_ROWS = 10;

type Sort = { column: number; descending: boolean };

/** Empty cells go last whichever way the column is sorted. */
function compareCells(a: ReportCell, b: ReportCell, descending: boolean) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const order =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b));
  return descending ? -order : order;
}

export function ReportTable({
  table,
  currency,
  onExport,
}: {
  table: ReportTableVM;
  currency: string | null;
  /** Absent when the caller may not export. */
  onExport?: () => Promise<void>;
}) {
  const [sort, setSort] = useState<Sort | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      sort
        ? [...table.rows].sort((a, b) =>
            compareCells(a[sort.column]!, b[sort.column]!, sort.descending),
          )
        : table.rows,
    [table.rows, sort],
  );
  const shown = showAll ? rows : rows.slice(0, FIRST_ROWS);

  async function download() {
    setExporting(true);
    setError(null);
    try {
      await onExport!();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not export. Please try again.',
      );
    } finally {
      setExporting(false);
    }
  }

  function sortBy(column: number) {
    // Numbers are most useful largest first, names from A.
    const descending = table.columns[column]!.format !== 'text';
    setSort((current) =>
      current?.column === column
        ? { column, descending: !current.descending }
        : { column, descending },
    );
  }

  return (
    <AdminTableCard
      loading={exporting}
      loadingLabel="Preparing the file"
      toolbar={
        <>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{table.title}</h2>
            {table.description && (
              <p className="mt-0.5 text-xs text-muted-foreground">{table.description}</p>
            )}
            {error && (
              <p role="alert" className="mt-1 text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          {onExport && rows.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              disabled={exporting}
              aria-label={`Export ${table.title} as CSV`}
              onClick={() => void download()}
            >
              <Download aria-hidden className="size-4" />
              Export CSV
            </Button>
          )}
        </>
      }
      footer={
        rows.length > FIRST_ROWS ? (
          <div className="border-t px-6 py-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ml-2"
              onClick={() => setShowAll((all) => !all)}
            >
              {showAll
                ? 'Show fewer'
                : `Show all ${rows.length.toLocaleString('en-US')} rows`}
            </Button>
          </div>
        ) : undefined
      }
    >
      <Table className={ADMIN_TABLE_CLASS} aria-label={table.title}>
        {/* Below desktop width each row stacks as name, then label and value pairs. */}
        <TableHeader className={cn(ADMIN_TABLE_HEADER_CLASS, 'max-lg:hidden')}>
          <TableRow>
            {table.columns.map(({ key, label, format }, index) => {
              const active = sort?.column === index;
              const Arrow = active && sort.descending ? ArrowDown : ArrowUp;
              return (
                <TableHead
                  key={key}
                  aria-sort={
                    active ? (sort.descending ? 'descending' : 'ascending') : undefined
                  }
                  className={cn(
                    ADMIN_TABLE_HEAD_CLASS,
                    index === 0 && 'pl-6',
                    index === table.columns.length - 1 && 'pr-6',
                    format !== 'text' && 'text-right',
                    'lg:whitespace-normal',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => sortBy(index)}
                    className={cn(
                      'inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground',
                      // The arrow goes on the inside, so the label lines up with its numbers.
                      format !== 'text' && 'flex-row-reverse text-right',
                    )}
                  >
                    {label}
                    <Arrow
                      aria-hidden
                      className={cn('size-3 shrink-0', !active && 'invisible')}
                    />
                  </button>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow className="hover:bg-transparent">
              <TableCell
                colSpan={table.columns.length}
                className="py-10 text-center text-muted-foreground"
              >
                Nothing to show for this period.
              </TableCell>
            </TableRow>
          )}
          {shown.map((row, rowIndex) => (
            <TableRow
              key={rowIndex}
              className={cn(
                ADMIN_TABLE_ROW_CLASS,
                'max-lg:grid max-lg:px-6 max-lg:py-3 sm:max-lg:grid-cols-2 sm:max-lg:gap-x-10',
              )}
            >
              {row.map((cell, index) => (
                <TableCell
                  key={table.columns[index]!.key}
                  className={cn(
                    'max-lg:flex max-lg:justify-between max-lg:gap-3 max-lg:px-0 max-lg:py-1',
                    index === 0 && 'font-medium sm:max-lg:col-span-2 lg:pl-6',
                    index === row.length - 1 && 'lg:pr-6',
                    table.columns[index]!.format !== 'text' &&
                      'tabular-nums lg:text-right',
                  )}
                >
                  {index > 0 && (
                    <span className="text-muted-foreground lg:hidden">
                      {table.columns[index]!.label}
                    </span>
                  )}
                  <span
                    className={cn(
                      table.columns[index]!.format !== 'text' && 'whitespace-nowrap',
                    )}
                  >
                    {formatValue(cell, table.columns[index]!.format, currency)}
                  </span>
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </AdminTableCard>
  );
}
