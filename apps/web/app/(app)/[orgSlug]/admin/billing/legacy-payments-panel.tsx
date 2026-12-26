'use client';

import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import {
  useCallback,
  useEffect,
  useState,
  useId,
  type FormEvent,
  type ReactNode,
} from 'react';
import type {
  LegacyImportVM,
  LegacyPaymentAllocation,
  LegacyPaymentLookupVM,
  LegacyPaymentVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldLegend,
  FieldSet,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from '@iconicedu/ui-web';
import { FileUp, Plus } from 'lucide-react';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  AdminTableSkeleton,
  LoadingRegion,
} from '@iconicedu/web/components/admin/admin-skeletons';
import { currencyOptions } from '@iconicedu/utils';
import {
  AdminField,
  AdminFormStatus,
  AdminNativeSelect,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { LEGACY_IMPORT_STATUS_LABELS } from '@iconicedu/web/lib/billing/legacy-payments.api';
import {
  LookupSelect,
  lookupName,
  lookupOptions,
  useBillingLookups,
} from '@iconicedu/web/components/admin/lookup-select';
import { ActionStatus, useStaffAction } from './use-staff-action';

const VERIFICATION_LABELS = {
  stripe_verified: 'Verified with Stripe',
  staff_reviewed: 'Reviewed with evidence',
  unverified: 'Unverified (history only)',
} as const;

const VERIFICATION_VARIANTS = {
  stripe_verified: 'default',
  staff_reviewed: 'secondary',
  unverified: 'outline',
} as const;

/** A titled group of fields inside the record dialog. */
function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <FieldSet className="gap-3 rounded-xl border border-border/60 p-4">
      <FieldLegend variant="label" className="mb-0">
        {legend}
      </FieldLegend>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </FieldSet>
  );
}

/** Where a recorded payment went: credit, a bill, or history only. */
function appliedSummary(payment: LegacyPaymentVM) {
  const parts = [
    payment.creditMinor > 0 &&
      `${formatMinor(payment.creditMinor, payment.currency)} credit`,
    payment.billAppliedMinor > 0 &&
      `${formatMinor(payment.billAppliedMinor, payment.currency)} to a bill`,
    payment.historicalMinor > 0 &&
      `${formatMinor(payment.historicalMinor, payment.currency)} history`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing applied';
}

function readText(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

/**
 * TASK-042: record payments families made through legacy Stripe Payment
 * Links, one at a time (prefilled from Stripe when the organization's account
 * can read it) or from a CSV with a dry run first. Recording never charges.
 */
export function LegacyPaymentsPanel({ ops }: { ops: BillingOperationsApi }) {
  const fid = useId();
  const { busy, error, notice, run } = useStaffAction();
  const lookups = useBillingLookups(ops);
  const [lookup, setLookup] = useState<LegacyPaymentLookupVM>();
  const [allocation, setAllocation] = useState<LegacyPaymentAllocation>('credit');
  const [problem, setProblem] = useState('');
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState<string>();
  const [preview, setPreview] = useState<LegacyImportVM>();
  const [dialog, setDialog] = useState<'record' | 'import' | null>(null);
  const [payments, setPayments] = useState<LegacyPaymentVM[] | null>(null);

  const loadPayments = useCallback(async () => {
    try {
      const result = await Promise.resolve().then(() => ops.legacyPayments());
      setPayments(result?.payments ?? []);
    } catch {
      setPayments([]);
    }
  }, [ops]);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  const families = lookupOptions.families(lookups);
  const familyName = (id: string) => {
    const name = lookupName(families, id);
    return name === id ? 'Family' : name;
  };
  const close = () => {
    setDialog(null);
    setProblem('');
  };

  async function prefill(form: HTMLFormElement) {
    const data = new FormData(form);
    const transactionId = String(data.get('transactionId') ?? '').trim();
    if (!transactionId) return setProblem('Enter the Stripe transaction id first.');
    setProblem('');
    const result = await run(
      () =>
        ops.lookupLegacyPayment({
          transactionId,
          sourceAccountId: String(data.get('sourceAccountId') ?? '').trim() || undefined,
        }),
      {
        fallback: 'Could not look up this payment.',
        done: (found) =>
          !found.verifiable
            ? 'Stripe cannot be read for this account: enter the details and attach evidence.'
            : found.found
              ? 'Found in Stripe: the verified details will be used.'
              : 'Stripe has no payment with this id.',
      },
    );
    if (result) setLookup(result);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    const currency = (value('currency') || lookup?.currency || '').toUpperCase();
    const money = (key: string) => {
      const text = value(key);
      if (!text) return undefined;
      return currency ? parseMajorToMinor(text, currency) : null;
    };
    const amountMinor = money('amount');
    const refundedMinor = money('refunded');
    const creditMinor = money('credit');
    if (amountMinor === null || refundedMinor === null || creditMinor === null) {
      setProblem('Enter amounts like 45.00, with the currency.');
      return;
    }
    setProblem('');
    const result = await run(
      () =>
        ops.recordLegacyPayment({
          familyId: value('familyId'),
          classroomId: value('classroomId') || undefined,
          sourceAccountId: value('sourceAccountId') || undefined,
          transactionId: value('transactionId'),
          paymentLinkReference: value('paymentLink') || undefined,
          amountMinor,
          currency: currency || undefined,
          refundedMinor,
          paidOn: value('paidOn') || undefined,
          allocation,
          billDocumentId:
            allocation === 'bill' ? value('billDocumentId') || undefined : undefined,
          creditMinor: allocation === 'credit' ? creditMinor : undefined,
          coveredUntil: value('coveredUntil') || undefined,
          evidence: value('evidence') || undefined,
          reason: value('reason'),
        }),
      {
        fallback: 'Could not record this payment.',
        done: ({ duplicate, payment }) =>
          duplicate
            ? 'This payment was already recorded.'
            : `Recorded: ${formatMinor(payment.creditMinor, payment.currency)} credit, ${formatMinor(
                payment.billAppliedMinor,
                payment.currency,
              )} to a bill, ${formatMinor(payment.historicalMinor, payment.currency)} history (${
                VERIFICATION_LABELS[payment.verification]
              }).`,
      },
    );
    if (result) {
      setLookup(undefined);
      setDialog(null);
      void loadPayments();
    }
  }

  async function importFile(apply: boolean) {
    const result = await run(() => ops.importLegacyPayments({ csv, fileName, apply }), {
      fallback: apply ? 'Could not import the file.' : 'Could not check the file.',
      done: (outcome) =>
        apply
          ? `Imported ${outcome.summary.ready + outcome.summary.partial + outcome.summary.refunded} payments.`
          : 'Dry run complete: nothing was recorded.',
    });
    if (result) setPreview(result);
    if (result && apply) void loadPayments();
  }

  const importable = preview
    ? preview.summary.ready + preview.summary.partial + preview.summary.refunded
    : 0;

  return (
    <AdminEditorPanel
      title="Legacy payment links"
      description="Payments families made through Stripe Payment Links before monthly billing. Record each one by its transaction id (pi_, ch_ or cs_); only the verified, unused part becomes credit. Recording never charges anyone."
      actions={
        <>
          <Button size="sm" variant="outline" onClick={() => setDialog('import')}>
            <FileUp className="size-4" aria-hidden />
            Import CSV
          </Button>
          <Button size="sm" onClick={() => setDialog('record')}>
            <Plus className="size-4" aria-hidden />
            Record payment
          </Button>
        </>
      }
    >
      {dialog === null && <ActionStatus error={error} notice={notice} />}

      {payments === null ? (
        <LoadingRegion label="Loading recorded payments…">
          <AdminTableSkeleton rows={4} columns={6} toolbar={false} />
        </LoadingRegion>
      ) : payments.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center">
          <p className="font-medium">No legacy payments recorded yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Record one at a time, or import a CSV with a dry run first.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table className={ADMIN_TABLE_CLASS} aria-label="Recorded legacy payments">
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Paid on
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Family</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Transaction</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Amount</TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Applied</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6')}>
                  Verification
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payments.map((payment) => (
                <TableRow key={payment.id} className={ADMIN_TABLE_ROW_CLASS}>
                  <TableCell className="py-3 pl-6 tabular-nums">
                    {payment.paidOn}
                  </TableCell>
                  <TableCell>
                    <p className="font-medium">{familyName(payment.familyId)}</p>
                    {payment.classroomTitle && (
                      <p className="text-xs text-muted-foreground">
                        {payment.classroomTitle}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <code className="text-xs">{payment.transactionId}</code>
                    {payment.importSource === 'csv' && (
                      <p className="text-xs text-muted-foreground">From CSV</p>
                    )}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {formatMinor(payment.amountMinor, payment.currency)}
                    {payment.refundedMinor > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {formatMinor(payment.refundedMinor, payment.currency)} refunded
                      </p>
                    )}
                  </TableCell>
                  <TableCell>{appliedSummary(payment)}</TableCell>
                  <TableCell className="pr-6">
                    <Badge variant={VERIFICATION_VARIANTS[payment.verification]}>
                      {VERIFICATION_LABELS[payment.verification]}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {dialog === 'record' && (
        <Dialog open onOpenChange={(open) => !open && !busy && close()}>
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Record payment</DialogTitle>
              <DialogDescription>
                Look the payment up in Stripe to fill in the verified details, or enter
                them with evidence when Stripe can’t be read.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-4" onSubmit={submit} aria-label="Record payment">
              <Group legend="Who paid">
                <LookupSelect
                  id={`${fid}-submit-familyId`}
                  name="familyId"
                  label="Billing family"
                  required
                  options={lookupOptions.families(lookups)}
                />
                <LookupSelect
                  id={`${fid}-submit-classroomId`}
                  name="classroomId"
                  label="Classroom"
                  options={lookupOptions.classrooms(lookups)}
                />
              </Group>
              <Group legend="Find it in Stripe">
                <AdminField
                  id={`${fid}-submit-sourceAccountId`}
                  label="Stripe account (blank for this organization’s)"
                >
                  <Input
                    id={`${fid}-submit-sourceAccountId`}
                    name="sourceAccountId"
                    placeholder="acct_…"
                  />
                </AdminField>
                <AdminField
                  id={`${fid}-submit-transactionId`}
                  label="Transaction id"
                  required
                >
                  <Input
                    id={`${fid}-submit-transactionId`}
                    name="transactionId"
                    required
                    placeholder="pi_…"
                  />
                </AdminField>
                <div className="sm:col-span-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={(event) => void prefill(event.currentTarget.form!)}
                  >
                    Look up in Stripe
                  </Button>
                  {lookup?.found && lookup.amountMinor !== null && lookup.currency && (
                    <span className="ml-3 text-sm">
                      {formatMinor(lookup.amountMinor, lookup.currency)} paid{' '}
                      {lookup.paidOn}
                      {lookup.refundedMinor
                        ? `, ${formatMinor(lookup.refundedMinor, lookup.currency)} refunded`
                        : ''}
                    </span>
                  )}
                </div>
              </Group>
              <Group legend="Payment details">
                <AdminField
                  id={`${fid}-submit-paymentLink`}
                  label="Payment link (reference)"
                >
                  <Input
                    id={`${fid}-submit-paymentLink`}
                    name="paymentLink"
                    maxLength={500}
                  />
                </AdminField>
                <AdminField id={`${fid}-submit-amount`} label="Amount">
                  <Input
                    id={`${fid}-submit-amount`}
                    name="amount"
                    inputMode="decimal"
                    placeholder="Verified from Stripe"
                  />
                </AdminField>
                <AdminField id={`${fid}-submit-currency`} label="Currency">
                  <AdminNativeSelect
                    id={`${fid}-submit-currency`}
                    name="currency"
                    defaultValue=""
                  >
                    <option value="">
                      {lookup?.currency
                        ? `From Stripe (${lookup.currency})`
                        : 'From Stripe'}
                    </option>
                    {currencyOptions().map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </AdminNativeSelect>
                </AdminField>
                <AdminField id={`${fid}-submit-refunded`} label="Refunded">
                  <Input
                    id={`${fid}-submit-refunded`}
                    name="refunded"
                    inputMode="decimal"
                    placeholder="0.00"
                  />
                </AdminField>
                <AdminField id={`${fid}-submit-paidOn`} label="Paid on">
                  <Input id={`${fid}-submit-paidOn`} name="paidOn" type="date" />
                </AdminField>
                <AdminField
                  id={`${fid}-submit-coveredUntil`}
                  label="Covered lessons until"
                >
                  <Input
                    id={`${fid}-submit-coveredUntil`}
                    name="coveredUntil"
                    type="date"
                  />
                </AdminField>
              </Group>
              <Group legend="What the payment does now">
                <AdminField id={`${fid}-submit-allocation`} label="Use it as">
                  <AdminNativeSelect
                    id={`${fid}-submit-allocation`}
                    value={allocation}
                    onChange={(event) =>
                      setAllocation(event.target.value as LegacyPaymentAllocation)
                    }
                  >
                    <option value="credit">Unused credit</option>
                    <option value="bill">Pays an issued bill</option>
                    <option value="history">History only</option>
                  </AdminNativeSelect>
                </AdminField>
                {allocation === 'bill' && (
                  <AdminField
                    id={`${fid}-submit-billDocumentId`}
                    label="Bill ID"
                    required
                  >
                    <Input
                      id={`${fid}-submit-billDocumentId`}
                      name="billDocumentId"
                      required
                    />
                  </AdminField>
                )}
                {allocation === 'credit' && (
                  <AdminField
                    id={`${fid}-submit-credit`}
                    label="Unused part (blank for all of it)"
                  >
                    <Input
                      id={`${fid}-submit-credit`}
                      name="credit"
                      inputMode="decimal"
                    />
                  </AdminField>
                )}
                <AdminField
                  id={`${fid}-submit-evidence`}
                  label="Evidence (needed when Stripe cannot be read)"
                  className="sm:col-span-2"
                >
                  <Textarea
                    id={`${fid}-submit-evidence`}
                    name="evidence"
                    maxLength={2000}
                  />
                </AdminField>
                <AdminField
                  id={`${fid}-submit-reason`}
                  label="Reason"
                  required
                  className="sm:col-span-2"
                >
                  <Input
                    id={`${fid}-submit-reason`}
                    name="reason"
                    required
                    minLength={3}
                    maxLength={1000}
                  />
                </AdminField>
              </Group>
              <AdminFormStatus error={problem} />
              <ActionStatus error={error} notice={notice} />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={close} disabled={busy}>
                  Cancel
                </Button>
                <AdminSubmitButton pending={busy}>Record payment</AdminSubmitButton>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {dialog === 'import' && (
        <Dialog open onOpenChange={(open) => !open && !busy && close()}>
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Import from CSV</DialogTitle>
              <DialogDescription>
                Check the file with a dry run first; nothing is recorded until you import.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Columns: family_id or guardian_email, classroom_id, stripe_account,
                transaction_id, payment_link, amount, currency, refunded, paid_on,
                allocation (bill, credit or history), bill_document_id, credit_amount,
                covered_until, evidence.
              </p>
              <Input
                type="file"
                accept=".csv,text/csv"
                aria-label="CSV file"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setFileName(file.name);
                  setCsv(await readText(file));
                  setPreview(undefined);
                }}
              />
              <ActionStatus error={error} notice={notice} />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={close} disabled={busy}>
                  Close
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !csv}
                  onClick={() => void importFile(false)}
                >
                  Dry run
                </Button>
                <Button
                  type="button"
                  disabled={busy || !preview || preview.applied || importable === 0}
                  onClick={() => void importFile(true)}
                >
                  Import {importable} payments
                </Button>
              </div>
              {preview && (
                <table className={cn(ADMIN_TABLE_CLASS, 'w-full text-sm')}>
                  <thead>
                    <tr className="text-left">
                      <th>Line</th>
                      <th>Transaction</th>
                      <th>Status</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((row) => (
                      <tr key={row.line} className="border-t">
                        <td>{row.line}</td>
                        <td>{row.transactionId ?? '—'}</td>
                        <td>
                          <Badge variant="secondary">
                            {LEGACY_IMPORT_STATUS_LABELS[row.status]}
                          </Badge>
                        </td>
                        <td>{row.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </AdminEditorPanel>
  );
}
