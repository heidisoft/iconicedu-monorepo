'use client';

import * as React from 'react';
import type { OrgAuditEventsResponse, OrgAuditEventVM } from '@iconicedu/shared-types';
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

/** Newest first; "Show older" appends the next page. */
export function OrgAuditLog({ orgId }: { orgId: string }) {
  const supabase = React.useMemo(() => createSupabaseBrowserClient(), []);
  const [events, setEvents] = React.useState<OrgAuditEventVM[] | null>(null);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState('');

  const load = React.useCallback(
    async (before: string | null) => {
      setBusy(true);
      setError('');
      try {
        const page = await createApiClient(supabase).get<OrgAuditEventsResponse>(
          `/org-audit/${encodeURIComponent(orgId)}`,
          { before },
          { cache: 'no-store' },
        );
        setEvents((current) =>
          before && current ? [...current, ...page.events] : page.events,
        );
        setNextCursor(page.nextCursor);
      } catch {
        setError('Could not load the audit log.');
      } finally {
        setBusy(false);
      }
    },
    [orgId, supabase],
  );

  React.useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <AdminTableCard
      loading={busy}
      loadingLabel="Loading audit events"
      footer={
        nextCursor ? (
          <div className="flex justify-end border-t px-6 py-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void load(nextCursor)}
            >
              Show older
            </Button>
          </div>
        ) : undefined
      }
    >
      {error && (
        <div className="px-6 pt-4">
          <AdminFormStatus error={error} />
        </div>
      )}
      {events === null ? (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">
          {busy ? 'Loading audit events…' : null}
        </p>
      ) : events.length === 0 ? (
        <AdminEmptyState
          className="m-6"
          title="Nothing recorded yet"
          description="Role, permission and rule changes appear here as they happen."
        />
      ) : (
        <Table className={ADMIN_TABLE_CLASS} aria-label="Audit events">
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
                <TableCell className="py-3 pl-6 whitespace-nowrap tabular-nums">
                  <time dateTime={event.createdAt}>{when(event.createdAt)}</time>
                </TableCell>
                <TableCell>{event.summary}</TableCell>
                <TableCell className="pr-6 text-muted-foreground">
                  {event.actorName ?? 'Unknown'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </AdminTableCard>
  );
}
