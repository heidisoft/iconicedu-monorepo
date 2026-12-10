'use client';

import { useState, useId, type FormEvent } from 'react';
import type {
  LegacyImportVM,
  LegacyPaymentAllocation,
  LegacyPaymentLookupVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input, Textarea } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormActions,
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
import { ActionStatus, useStaffAction } from './use-staff-action';

const VERIFICATION_LABELS = {
  stripe_verified: 'Verified with Stripe',
  staff_reviewed: 'Reviewed with evidence',
  unverified: 'Unverified (history only)',
} as const;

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
  const [lookup, setLookup] = useState<LegacyPaymentLookupVM>();
  const [allocation, setAllocation] = useState<LegacyPaymentAllocation>('credit');
  const [problem, setProblem] = useState('');
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState<string>();
  const [preview, setPreview] = useState<LegacyImportVM>();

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
    if (result) setLookup(undefined);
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
  }

  const importable = preview
    ? preview.summary.ready + preview.summary.partial + preview.summary.refunded
    : 0;

  return (
    <section aria-labelledby="legacy-heading" className="space-y-6">
      <div className="space-y-1">
        <h2 id="legacy-heading" className="text-lg font-semibold">
          Legacy payment links
        </h2>
        <p className="text-sm text-muted-foreground">
          Record payments families made through Stripe Payment Links before monthly
          billing. Use the payment’s transaction id (pi_, ch_ or cs_); a link URL is only
          a reference. Only the verified, unused part becomes credit.
        </p>
      </div>
      <ActionStatus error={error} notice={notice} />

      <form className="space-y-4" onSubmit={submit}>
        <AdminFieldGroup columns={2}>
          <AdminField id={`${fid}-submit-familyId`} label="Billing family ID" required>
            <Input id={`${fid}-submit-familyId`} name="familyId" required />
          </AdminField>
          <AdminField id={`${fid}-submit-classroomId`} label="Classroom ID">
            <Input id={`${fid}-submit-classroomId`} name="classroomId" />
          </AdminField>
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
          <AdminField id={`${fid}-submit-transactionId`} label="Transaction id" required>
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
                {formatMinor(lookup.amountMinor, lookup.currency)} paid {lookup.paidOn}
                {lookup.refundedMinor
                  ? `, ${formatMinor(lookup.refundedMinor, lookup.currency)} refunded`
                  : ''}
              </span>
            )}
          </div>
          <AdminField id={`${fid}-submit-paymentLink`} label="Payment link (reference)">
            <Input id={`${fid}-submit-paymentLink`} name="paymentLink" maxLength={500} />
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
            <Input
              id={`${fid}-submit-currency`}
              name="currency"
              maxLength={3}
              placeholder={lookup?.currency ?? 'USD'}
            />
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
          <AdminField id={`${fid}-submit-coveredUntil`} label="Covered lessons until">
            <Input id={`${fid}-submit-coveredUntil`} name="coveredUntil" type="date" />
          </AdminField>
          <AdminField id={`${fid}-submit-allocation`} label="What the payment does now">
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
            <AdminField id={`${fid}-submit-billDocumentId`} label="Bill ID" required>
              <Input id={`${fid}-submit-billDocumentId`} name="billDocumentId" required />
            </AdminField>
          )}
          {allocation === 'credit' && (
            <AdminField
              id={`${fid}-submit-credit`}
              label="Unused part (blank for all of it)"
            >
              <Input id={`${fid}-submit-credit`} name="credit" inputMode="decimal" />
            </AdminField>
          )}
          <AdminField
            id={`${fid}-submit-evidence`}
            label="Evidence (needed when Stripe cannot be read)"
            className="sm:col-span-2"
          >
            <Textarea id={`${fid}-submit-evidence`} name="evidence" maxLength={2000} />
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
        </AdminFieldGroup>
        <AdminFormStatus error={problem} />
        <AdminFormActions>
          <AdminSubmitButton pending={busy}>Record payment</AdminSubmitButton>
        </AdminFormActions>
      </form>

      <div className="space-y-3">
        <h3 className="font-medium">Import from CSV</h3>
        <p className="text-sm text-muted-foreground">
          Columns: family_id or guardian_email, classroom_id, stripe_account,
          transaction_id, payment_link, amount, currency, refunded, paid_on, allocation
          (bill, credit or history), bill_document_id, credit_amount, covered_until,
          evidence.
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
        <div className="flex gap-2">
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
          <table className="w-full text-sm">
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
    </section>
  );
}
