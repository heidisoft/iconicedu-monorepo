'use client';

import { Fragment, useState, useId, type FormEvent } from 'react';
import {
  Button,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { Download } from 'lucide-react';
import {
  AdminField,
  AdminFormStatus,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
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
import {
  billingLookupsSource,
  LookupSelect,
  lookupOptions,
  useBillingLookups,
} from '@iconicedu/web/components/admin/lookup-select';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type AuditPage = {
  events: {
    id: string;
    createdAt: string;
    actorKind: string;
    actorId: string | null;
    action: string;
    targetId: string;
    reason: string;
    beforeValues: unknown;
    afterValues: unknown;
  }[];
  nextOffset: number | null;
};

type Filters = {
  familyId?: string;
  actorId?: string;
  targetId?: string;
  action?: string;
  from?: string;
  before?: string;
};

export function BillingAudit({ orgId }: { orgId: string }) {
  const fid = useId();
  const [filters, setFilters] = useState<Filters>({});
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<AuditPage>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string>();
  const lookups = useBillingLookups(billingLookupsSource(orgId));

  async function load(nextFilters: Filters, offset = 0) {
    setBusy(true);
    setError('');
    setPage(undefined);
    try {
      const api = createApiClient(createSupabaseBrowserClient());
      const result = await api.get<AuditPage>(
        `/billing/${encodeURIComponent(orgId)}/audit`,
        { ...nextFilters, offset },
        { cache: 'no-store' },
      );
      setFilters(nextFilters);
      setOffset(offset);
      setPage(result);
    } catch {
      setError(
        'Could not load the billing audit log. Check your permissions and filters.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setBusy(true);
    setError('');
    try {
      const api = createApiClient(createSupabaseBrowserClient());
      const csv = await api.getText(
        `/billing/${encodeURIComponent(orgId)}/audit/export`,
        { ...filters, offset },
        { cache: 'no-store' },
      );
      const url = URL.createObjectURL(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'billing-audit.csv';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      setError('Could not download the billing audit CSV.');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '').trim() || undefined;
    const from = value('from');
    const before = value('before');
    void load({
      familyId: value('familyId'),
      actorId: value('actorId'),
      targetId: value('targetId'),
      action: value('action'),
      from: from ? `${from}T00:00:00Z` : undefined,
      before: before ? `${before}T00:00:00Z` : undefined,
    });
  }

  const when = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? iso
      : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  };

  return (
    <AdminEditorPanel
      title="Billing audit log"
      description="Every billing change, who made it and why. Filter, then open an event to see what changed."
      actions={
        page?.events.length ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void download()}
          >
            <Download className="size-4" aria-hidden />
            Download page as CSV
          </Button>
        ) : undefined
      }
    >
      <AdminTableCard
        loading={busy}
        loadingLabel="Loading audit events"
        toolbar={
          <form
            onSubmit={submit}
            aria-label="Audit filters"
            className="grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <LookupSelect
              id={`${fid}-submit-familyId`}
              name="familyId"
              label="Family (ledger events)"
              options={lookupOptions.families(lookups)}
            />
            <AdminField id={`${fid}-submit-action`} label="Action">
              <Input
                id={`${fid}-submit-action`}
                name="action"
                placeholder="e.g. ledger_purchase_posted"
              />
            </AdminField>
            <AdminField id={`${fid}-submit-actorId`} label="Actor ID">
              <Input id={`${fid}-submit-actorId`} name="actorId" />
            </AdminField>
            <AdminField id={`${fid}-submit-targetId`} label="Target ID">
              <Input id={`${fid}-submit-targetId`} name="targetId" />
            </AdminField>
            <AdminField id={`${fid}-submit-from`} label="From (UTC)">
              <Input id={`${fid}-submit-from`} type="date" name="from" />
            </AdminField>
            <AdminField id={`${fid}-submit-before`} label="Before (UTC)">
              <Input id={`${fid}-submit-before`} type="date" name="before" />
            </AdminField>
            <div className="flex justify-end sm:col-span-2 lg:col-span-3">
              <AdminSubmitButton pending={busy}>Search audit log</AdminSubmitButton>
            </div>
          </form>
        }
        footer={
          page?.nextOffset != null ? (
            <div className="flex justify-end border-t px-6 py-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void load(filters, page.nextOffset!)}
              >
                Next page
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
        {!page ? (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">
            {busy ? 'Loading audit events…' : 'Search to see audit events.'}
          </p>
        ) : page.events.length === 0 ? (
          <AdminEmptyState
            className="m-6"
            title="No audit events matched"
            description="Try a wider date range or fewer filters."
          />
        ) : (
          <Table className={ADMIN_TABLE_CLASS} aria-label="Audit events">
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>When</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Action</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Reason</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Actor</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                  <span className="sr-only">Details</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.events.map((entry) => {
                const expanded = open === entry.id;
                return (
                  <Fragment key={entry.id}>
                    <TableRow className={ADMIN_TABLE_ROW_CLASS}>
                      <TableCell className="py-3 pl-6 tabular-nums">
                        <time dateTime={entry.createdAt}>{when(entry.createdAt)}</time>
                      </TableCell>
                      <TableCell>
                        <code className="text-xs">{entry.action}</code>
                      </TableCell>
                      <TableCell>{entry.reason}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {entry.actorId ?? entry.actorKind}
                      </TableCell>
                      <TableCell className="pr-6 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant={expanded ? 'secondary' : 'ghost'}
                          aria-expanded={expanded}
                          onClick={() => setOpen(expanded ? undefined : entry.id)}
                        >
                          {expanded ? 'Hide changes' : 'Changes'}
                        </Button>
                      </TableCell>
                    </TableRow>
                    {expanded && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={5} className="bg-muted/20 px-6 py-4">
                          <p className="mb-3 text-xs text-muted-foreground">
                            Target {entry.targetId}
                          </p>
                          <div className="grid gap-4 md:grid-cols-2">
                            {(
                              [
                                ['Before', entry.beforeValues],
                                ['After', entry.afterValues],
                              ] as const
                            ).map(([label, values]) => (
                              <div key={label} className="min-w-0">
                                <p className="mb-1 text-xs font-medium">{label}</p>
                                <pre className="max-h-64 overflow-auto rounded-lg border bg-background p-3 text-xs">
                                  {JSON.stringify(values, null, 2)}
                                </pre>
                              </div>
                            ))}
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        )}
      </AdminTableCard>
    </AdminEditorPanel>
  );
}
