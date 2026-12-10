'use client';

import { useState, useId, type FormEvent } from 'react';
import { Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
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

  return (
    <section aria-labelledby="billing-audit-heading" className="space-y-4">
      <h2 id="billing-audit-heading" className="text-lg font-semibold">
        Billing audit log
      </h2>
      <form onSubmit={submit} className={adminFieldRowClass}>
        <AdminField id={`${fid}-submit-familyId`} label="Family ID (ledger events)">
          <Input id={`${fid}-submit-familyId`} name="familyId" />
        </AdminField>
        <AdminField id={`${fid}-submit-actorId`} label="Actor ID">
          <Input id={`${fid}-submit-actorId`} name="actorId" />
        </AdminField>
        <AdminField id={`${fid}-submit-targetId`} label="Target ID">
          <Input id={`${fid}-submit-targetId`} name="targetId" />
        </AdminField>
        <AdminField id={`${fid}-submit-action`} label="Action">
          <Input id={`${fid}-submit-action`} name="action" />
        </AdminField>
        <AdminField id={`${fid}-submit-from`} label="From (UTC)">
          <Input id={`${fid}-submit-from`} type="date" name="from" />
        </AdminField>
        <AdminField id={`${fid}-submit-before`} label="Before (UTC)">
          <Input id={`${fid}-submit-before`} type="date" name="before" />
        </AdminField>
        <AdminSubmitButton pending={busy}>Search audit log</AdminSubmitButton>
      </form>
      {busy && <p role="status">Loading audit events…</p>}
      {error && <p role="alert">{error}</p>}
      {page && page.events.length === 0 && <p>No audit events matched.</p>}
      {!!page?.events.length && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void download()}
        >
          Download page as CSV
        </Button>
      )}
      {page?.events.map((entry) => (
        <details key={entry.id} className="rounded-md border p-3">
          <summary className="cursor-pointer">
            <time dateTime={entry.createdAt}>{entry.createdAt}</time>
            {' · '}
            {entry.action}
          </summary>
          <p>{entry.reason}</p>
          <p>
            Actor {entry.actorId ?? entry.actorKind} · Target {entry.targetId}
          </p>
          <p>Before</p>
          <pre className="overflow-auto">
            {JSON.stringify(entry.beforeValues, null, 2)}
          </pre>
          <p>After</p>
          <pre className="overflow-auto">
            {JSON.stringify(entry.afterValues, null, 2)}
          </pre>
        </details>
      ))}
      {page?.nextOffset != null && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void load(filters, page.nextOffset!)}
        >
          Next page
        </Button>
      )}
    </section>
  );
}
