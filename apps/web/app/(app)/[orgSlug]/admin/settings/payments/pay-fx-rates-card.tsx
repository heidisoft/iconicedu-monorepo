'use client';

import * as React from 'react';
import type { PayFxRateVM, PublishPayFxRatePayload } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  AdminTableSkeleton,
  LoadingRegion,
} from '@iconicedu/web/components/admin/admin-skeletons';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import {
  AdminField,
  AdminFormStatus,
  AdminNativeSelect,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

export interface PayFxRatesApi {
  list: (month: string) => Promise<PayFxRateVM[]>;
  publish: (input: PublishPayFxRatePayload) => Promise<{ id: string }>;
}

function defaultApi(orgId: string): PayFxRatesApi {
  const base = `/billing/${encodeURIComponent(orgId)}/pricing/pay-fx-rates`;
  const api = () => createApiClient(createSupabaseBrowserClient());
  return {
    list: (month) => api().get<PayFxRateVM[]>(base, { month }, { cache: 'no-store' }),
    publish: (input) => api().post<{ id: string }>(base, input),
  };
}

/** YYYY-MM of a date, `offset` months on. */
function monthOf(date: Date, offset = 0) {
  const shifted = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1),
  );
  return shifted.toISOString().slice(0, 7);
}

const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const SOURCE: Record<NonNullable<PayFxRateVM['source']>, string> = {
  feed: 'Rates service',
  manual: 'Your manual rate',
  staff: 'Set by staff',
};

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * ADR-026 step 2: the exchange rate for each month that tutors paid in another
 * currency are paid at. The rates service's rate is locked the first time a
 * lesson that month is charged; staff can set their own until then.
 */
export function PayFxRatesCard({ orgId, api }: { orgId: string; api?: PayFxRatesApi }) {
  const client = React.useMemo(() => api ?? defaultApi(orgId), [api, orgId]);
  const months = React.useMemo(() => {
    const now = new Date();
    return [monthOf(now, -1), monthOf(now), monthOf(now, 1)];
  }, []);
  const [month, setMonth] = React.useState(months[1]!);
  const [rows, setRows] = React.useState<PayFxRateVM[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<PayFxRateVM | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const monthId = React.useId();
  const rateId = React.useId();
  const reasonId = React.useId();

  const refresh = React.useCallback(async () => {
    setRows(null);
    setLoadError(null);
    try {
      setRows(await client.list(month));
    } catch (error) {
      setLoadError(errorText(error, 'Could not load the rates.'));
    }
  }, [client, month]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const fields = new FormData(event.currentTarget);
    const rate = String(fields.get('rate') ?? '').trim();
    const reason = String(fields.get('reason') ?? '').trim();
    if (!/^\d{1,10}(\.\d{1,10})?$/.test(rate) || Number(rate) <= 0) {
      setFormError('Enter a rate above 0, with up to 10 decimal places.');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      await client.publish({ payCurrency: editing.payCurrency, month, rate, reason });
      setNotice(
        `Saved: 1 ${editing.billingCurrency} = ${rate} ${editing.payCurrency} for ${monthLabel(month)}.`,
      );
      setEditing(null);
      await refresh();
    } catch (error) {
      setFormError(errorText(error, 'Could not save the rate.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminEditorPanel
      title="Tutor pay exchange rates"
      description="Tutors paid in another currency get the same amount in their currency every month. Each month has one exchange rate: the rates service’s rate is locked the first time a lesson that month is charged, and you can set your own before then. The academy’s margin, not the tutor’s pay, moves with the rate."
      actions={
        <AdminField id={monthId} label="Month">
          <AdminNativeSelect
            id={monthId}
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          >
            {months.map((value) => (
              <option key={value} value={value}>
                {monthLabel(value)}
              </option>
            ))}
          </AdminNativeSelect>
        </AdminField>
      }
    >
      <AdminFormStatus error={loadError} notice={notice} />
      {rows === null && !loadError ? (
        <LoadingRegion label="Loading rates…">
          <AdminTableSkeleton rows={2} columns={4} toolbar={false} />
        </LoadingRegion>
      ) : rows && rows.length ? (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table className={ADMIN_TABLE_CLASS} aria-label="Tutor pay exchange rates">
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Pay currency
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Rate</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Today</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.payCurrency} className={ADMIN_TABLE_ROW_CLASS}>
                  <TableCell className="py-3 pl-6">
                    <p className="font-medium">{row.payCurrency}</p>
                    <p className="text-muted-foreground text-xs">
                      {row.tutorCount === 1 ? '1 tutor' : `${row.tutorCount} tutors`}
                    </p>
                  </TableCell>
                  <TableCell>
                    {row.rate ? (
                      <>
                        <p className="tabular-nums">
                          1 {row.billingCurrency} = {row.rate} {row.payCurrency}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {row.source ? SOURCE[row.source] : null}
                          {' · '}
                          {row.locked ? (
                            <Badge variant="secondary">Locked</Badge>
                          ) : (
                            'Can change until a lesson is charged'
                          )}
                        </p>
                      </>
                    ) : (
                      <p className="text-muted-foreground text-sm">
                        Not set: today’s rate locks when the first lesson is charged.
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">
                    {row.todayRate ?? 'Unavailable'}
                  </TableCell>
                  <TableCell className="pr-6 text-right">
                    {row.locked ? null : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setFormError(null);
                          setEditing(row);
                        }}
                      >
                        Set rate
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : rows ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center">
          <p className="text-muted-foreground text-sm">
            No tutor is paid in another currency in {monthLabel(month)}. Set a tutor’s pay
            currency on their Rates tab.
          </p>
        </div>
      ) : null}

      {editing && (
        <Dialog open onOpenChange={(next) => !next && !busy && setEditing(null)}>
          <DialogContent className="sm:max-w-lg">
            <form
              onSubmit={(event) => void save(event)}
              className="space-y-4"
              aria-label={`Set the ${editing.payCurrency} rate`}
            >
              <DialogHeader>
                <DialogTitle>
                  Set the {editing.payCurrency} rate for {monthLabel(month)}
                </DialogTitle>
                <DialogDescription>
                  How many {editing.payCurrency} one {editing.billingCurrency} buys. Every
                  lesson that month uses it; once one is charged it can’t change.
                </DialogDescription>
              </DialogHeader>
              <AdminField
                id={rateId}
                label={`${editing.payCurrency} per 1 ${editing.billingCurrency}`}
                required
              >
                <Input
                  id={rateId}
                  name="rate"
                  inputMode="decimal"
                  required
                  defaultValue={editing.rate ?? editing.todayRate ?? ''}
                />
              </AdminField>
              <AdminField id={reasonId} label="Reason" required>
                <Textarea id={reasonId} name="reason" required maxLength={1000} />
              </AdminField>
              <AdminFormStatus error={formError} />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditing(null)}
                  disabled={busy}
                >
                  Cancel
                </Button>
                <AdminSubmitButton pending={busy} disabled={busy}>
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
