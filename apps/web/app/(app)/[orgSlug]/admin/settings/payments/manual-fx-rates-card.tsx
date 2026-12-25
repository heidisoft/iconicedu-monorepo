'use client';

import * as React from 'react';
import type { OrgManualFxRatesResponse } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenuItem,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { Plus, Trash2 } from 'lucide-react';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  AdminTableSkeleton,
  LoadingRegion,
} from '@iconicedu/web/components/admin/admin-skeletons';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { currencyDisplayName, currencyOptions } from '@iconicedu/utils';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormStatus,
  AdminNativeSelect,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; data: OrgManualFxRatesResponse }
  | { kind: 'error'; message: string };

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * Exchange rates billing staff set by hand for the "≈" estimates tutors see
 * beside their pay (families never see one, ADR-035). They are used when the public rates feed cannot be reached, and
 * for currencies the feed does not quote. Nothing is charged at these rates; a
 * tutor pay month (ADR-026) locks one only when the feed has no rate.
 */
export function ManualFxRatesCard({ orgId }: { orgId: string }) {
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<{ ok: boolean; text: string } | null>(
    null,
  );
  // The rate being added (quote null) or changed, shown in a dialog.
  const [editing, setEditing] = React.useState<{ quote: string | null } | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);
  const path = `/fx/orgs/${encodeURIComponent(orgId)}/manual-rates`;
  const currencyId = React.useId();
  const rateId = React.useId();

  const refresh = React.useCallback(async () => {
    try {
      const api = createApiClient(createSupabaseBrowserClient());
      const data = await api.get<OrgManualFxRatesResponse>(path, undefined, {
        cache: 'no-store',
      });
      setLoad({ kind: 'ready', data });
    } catch (error) {
      setLoad({ kind: 'error', message: errorText(error, 'Could not load rates.') });
    }
  }, [path]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const data = load.kind === 'ready' ? load.data : null;
  const base = data?.base ?? null;

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const quote = editing?.quote ?? String(fields.get('quote') ?? '');
    const rate = Number(fields.get('rate'));
    if (!quote || !Number.isFinite(rate) || rate <= 0) {
      setFormError('Choose a currency and enter a rate above 0.');
      return;
    }
    setBusy('save');
    setFormError(null);
    try {
      const api = createApiClient(createSupabaseBrowserClient());
      const next = await api.put<OrgManualFxRatesResponse>(
        `${path}/${encodeURIComponent(quote)}`,
        { rate },
      );
      setLoad({ kind: 'ready', data: next });
      setMessage({ ok: true, text: `Saved: 1 ${base} = ${rate} ${quote}.` });
      setEditing(null);
    } catch (error) {
      setFormError(errorText(error, 'Could not save the rate.'));
    } finally {
      setBusy(null);
    }
  }

  async function remove(quote: string) {
    setBusy(quote);
    setMessage(null);
    try {
      const api = createApiClient(createSupabaseBrowserClient());
      const next = await api.delete<OrgManualFxRatesResponse>(
        `${path}/${encodeURIComponent(quote)}`,
      );
      setLoad({ kind: 'ready', data: next });
      setMessage({ ok: true, text: `Removed the ${quote} rate.` });
    } catch (error) {
      setMessage({ ok: false, text: errorText(error, 'Could not remove the rate.') });
    } finally {
      setBusy(null);
    }
  }

  const open = (quote: string | null) => {
    setFormError(null);
    setEditing({ quote });
  };
  const editingRow = editing?.quote
    ? data?.rates.find((row) => row.quote === editing.quote)
    : undefined;

  return (
    <AdminEditorPanel
      title="Manual exchange rates"
      description="Tutors can see “≈” estimates of their pay in their own currency. When the exchange rate service can’t be reached, or doesn’t list a currency, these rates are used instead. Families see only prices in their billing currency; where you have not set a price in that currency, these rates help set it. If the service is down when a tutor pay month locks its rate, your rate for that currency is used."
      actions={
        base ? (
          <Button size="sm" onClick={() => open(null)} disabled={busy !== null}>
            <Plus className="size-4" aria-hidden />
            Add rate
          </Button>
        ) : undefined
      }
    >
      {load.kind === 'loading' ? (
        <LoadingRegion label="Loading rates…">
          <AdminTableSkeleton rows={3} columns={4} toolbar={false} />
        </LoadingRegion>
      ) : load.kind === 'error' ? (
        <p role="alert" className="text-sm">
          {load.message}
        </p>
      ) : !base ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center">
          <p className="text-muted-foreground text-sm">
            Publish billing settings with a currency first.
          </p>
        </div>
      ) : (
        <>
          <p className="text-sm">
            {data?.feedAvailable && data.feedRatesAsOf ? (
              <>
                <Badge variant="secondary">Rates service working</Badge>{' '}
                <span className="text-muted-foreground">
                  Rates from {formatDate(data.feedRatesAsOf)}. Your rates fill in only for
                  currencies it doesn’t list.
                </span>
              </>
            ) : (
              <>
                <Badge variant="outline">Rates service unavailable</Badge>{' '}
                <span className="text-muted-foreground">
                  Estimates use only the rates below until it is back.
                </span>
              </>
            )}
          </p>
          <AdminFormStatus
            error={message && !message.ok ? message.text : null}
            notice={message?.ok ? message.text : null}
          />
          {data?.rates.length ? (
            <div className="overflow-hidden rounded-xl border bg-card">
              <Table className={ADMIN_TABLE_CLASS} aria-label="Manual exchange rates">
                <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
                  <TableRow>
                    <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                      Currency
                    </TableHead>
                    <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Rate</TableHead>
                    <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Service rate</TableHead>
                    <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Updated</TableHead>
                    <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6')}>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.rates.map((row) => (
                    <TableRow key={row.quote} className={ADMIN_TABLE_ROW_CLASS}>
                      <TableCell className="py-3 pl-6">
                        <p className="font-medium">{row.quote}</p>
                        <p className="text-muted-foreground text-xs">
                          {currencyDisplayName(row.quote)}
                        </p>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        1 {base} = {row.rate} {row.quote}
                      </TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">
                        {row.feedRate !== null
                          ? row.feedRate.toLocaleString(undefined, {
                              maximumFractionDigits: 6,
                            })
                          : 'Not listed'}
                      </TableCell>
                      <TableCell>{formatDate(row.updatedAt)}</TableCell>
                      <TableCell className="pr-6">
                        <AdminRowActions
                          name={`the ${row.quote} rate`}
                          editTitle="Change rate"
                          pending={busy === row.quote}
                          disabled={busy !== null}
                          onEdit={() => open(row.quote)}
                        >
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => void remove(row.quote)}
                          >
                            <Trash2 className="size-4" />
                            Remove
                          </DropdownMenuItem>
                        </AdminRowActions>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center">
              <p className="text-muted-foreground text-sm">No manual rates yet.</p>
            </div>
          )}
        </>
      )}

      {editing && base && (
        <Dialog open onOpenChange={(next) => !next && busy === null && setEditing(null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            <form
              onSubmit={(event) => void save(event)}
              className="space-y-4"
              aria-label={editing.quote ? `Change the ${editing.quote} rate` : 'Add rate'}
            >
              <DialogHeader>
                <DialogTitle>
                  {editing.quote ? `Change the ${editing.quote} rate` : 'Add rate'}
                </DialogTitle>
                <DialogDescription>
                  How many units of the currency one {base} buys.
                </DialogDescription>
              </DialogHeader>
              <AdminFieldGroup columns={2}>
                {editing.quote ? null : (
                  <AdminField id={currencyId} label="Currency" required>
                    <AdminNativeSelect
                      id={currencyId}
                      name="quote"
                      required
                      defaultValue=""
                    >
                      <option value="" disabled>
                        Choose a currency
                      </option>
                      {currencyOptions()
                        .filter((option) => option.value !== base)
                        .map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                    </AdminNativeSelect>
                  </AdminField>
                )}
                <AdminField id={rateId} label={`Units per 1 ${base}`} required>
                  <Input
                    id={rateId}
                    name="rate"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    required
                    defaultValue={editingRow?.rate}
                  />
                </AdminField>
              </AdminFieldGroup>
              <AdminFormStatus error={formError} />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditing(null)}
                  disabled={busy !== null}
                >
                  Cancel
                </Button>
                <AdminSubmitButton pending={busy === 'save'} disabled={busy !== null}>
                  Save rate
                </AdminSubmitButton>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </AdminEditorPanel>
  );
}
