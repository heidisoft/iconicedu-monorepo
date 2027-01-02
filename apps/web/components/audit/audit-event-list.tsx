'use client';

import * as React from 'react';
import {
  AUDIT_CATEGORY_LABELS,
  type AuditCategory,
  type AuditChangeVM,
  type AuditEventVM,
  type AuditEventsPageVM,
} from '@iconicedu/shared-types';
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
import { AdminFormStatus } from '@iconicedu/web/components/admin/admin-form';
import {
  AdminEmptyState,
  AdminTableCard,
} from '@iconicedu/web/components/admin/admin-table-card';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

function when(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function shown(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function fieldLabel(field: string) {
  const words = field
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function byLine(event: AuditEventVM) {
  if (event.actorName) return event.actorName;
  if (event.actorKind === 'provider') return 'Payment provider';
  if (event.actorKind === 'account') return 'Someone';
  return 'Automatic';
}

function Changes({ changes }: { changes: AuditChangeVM[] }) {
  return (
    <details className="mt-1 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none">
        {changes.length === 1 ? '1 change' : `${changes.length} changes`}
      </summary>
      <dl className="mt-1 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5">
        {changes.map((change) => (
          <React.Fragment key={change.field}>
            <dt className="font-medium">{fieldLabel(change.field)}</dt>
            <dd className="break-words">
              {shown(change.before)} → {shown(change.after)}
            </dd>
          </React.Fragment>
        ))}
      </dl>
    </details>
  );
}

export type AuditEventListProps = {
  /** The API path that serves the page, for example `/audit/<orgId>/me`. */
  path: string;
  ariaLabel: string;
  emptyTitle: string;
  emptyDescription: string;
  /** Offer a CSV download of the same filters (the organization log). */
  exportPath?: string;
  exportFileName?: string;
};

/** Newest first, filtered by category; "Show older" appends the next page. */
export function AuditEventList({
  path,
  ariaLabel,
  emptyTitle,
  emptyDescription,
  exportPath,
  exportFileName = 'audit-log.csv',
}: AuditEventListProps) {
  const supabase = React.useMemo(() => createSupabaseBrowserClient(), []);
  const [events, setEvents] = React.useState<AuditEventVM[] | null>(null);
  const [categories, setCategories] = React.useState<AuditCategory[]>([]);
  const [category, setCategory] = React.useState<AuditCategory | ''>('');
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState('');

  const load = React.useCallback(
    async (before: string | null, filter: AuditCategory | '') => {
      setBusy(true);
      setError('');
      try {
        const page = await createApiClient(supabase).get<AuditEventsPageVM>(
          path,
          { before, category: filter || null },
          { cache: 'no-store' },
        );
        setEvents((current) =>
          before && current ? [...current, ...page.events] : page.events,
        );
        setCategories(page.categories);
        setNextCursor(page.nextCursor);
      } catch {
        setError('Could not load the history.');
      } finally {
        setBusy(false);
      }
    },
    [path, supabase],
  );

  React.useEffect(() => {
    void load(null, category);
  }, [load, category]);

  async function download() {
    if (!exportPath) return;
    setBusy(true);
    setError('');
    try {
      const csv = await createApiClient(supabase).getText(
        exportPath,
        { category: category || null },
        { cache: 'no-store' },
      );
      const url = URL.createObjectURL(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = exportFileName;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      setError('Could not download the CSV.');
    } finally {
      setBusy(false);
    }
  }

  const filterId = React.useId();

  return (
    <AdminTableCard
      loading={busy}
      loadingLabel="Loading history"
      footer={
        nextCursor ? (
          <div className="flex justify-end border-t px-6 py-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void load(nextCursor, category)}
            >
              Show older
            </Button>
          </div>
        ) : undefined
      }
    >
      {(categories.length > 1 || exportPath) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-4">
          {categories.length > 1 ? (
            <label htmlFor={filterId} className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Show</span>
              <select
                id={filterId}
                className="h-8 rounded-md border bg-background px-2 text-sm"
                value={category}
                onChange={(event) =>
                  setCategory(event.target.value as AuditCategory | '')
                }
              >
                <option value="">Everything</option>
                {categories.map((value) => (
                  <option key={value} value={value}>
                    {AUDIT_CATEGORY_LABELS[value]}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span />
          )}
          {exportPath ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void download()}
            >
              Download CSV
            </Button>
          ) : null}
        </div>
      )}
      {error && (
        <div className="px-6 pt-4">
          <AdminFormStatus error={error} />
        </div>
      )}
      {events === null ? (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">
          {busy ? 'Loading history…' : null}
        </p>
      ) : events.length === 0 ? (
        <AdminEmptyState
          className="m-6"
          title={emptyTitle}
          description={emptyDescription}
        />
      ) : (
        <Table className={ADMIN_TABLE_CLASS} aria-label={ariaLabel}>
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>When</TableHead>
              <TableHead className={ADMIN_TABLE_HEAD_CLASS}>What happened</TableHead>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6')}>By</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {events.map((event) => (
              <TableRow key={event.id} className={ADMIN_TABLE_ROW_CLASS}>
                <TableCell className="py-3 pl-6 align-top whitespace-nowrap tabular-nums">
                  <time dateTime={event.createdAt}>{when(event.createdAt)}</time>
                </TableCell>
                <TableCell className="align-top">
                  <span>{event.summary}</span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {AUDIT_CATEGORY_LABELS[event.category]}
                  </span>
                  {event.reason ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Reason: {event.reason}
                    </p>
                  ) : null}
                  {event.changes.length > 0 ? <Changes changes={event.changes} /> : null}
                </TableCell>
                <TableCell className="pr-6 align-top text-muted-foreground">
                  {byLine(event)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </AdminTableCard>
  );
}
