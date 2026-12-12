'use client';

import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { AdminTableCard } from '@iconicedu/web/components/admin/admin-table-card';
import { FilterDropdown } from '@iconicedu/web/components/admin/admin-filter-bar';

import { useCallback, useEffect, useState, useId, type FormEvent } from 'react';
import type { BillingDocumentStatus, BillingDocumentVM } from '@iconicedu/shared-types';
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
import {
  AdminField,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  DOCUMENT_KIND_LABELS,
  formatMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import type { BillingStaffOps } from '@iconicedu/web/lib/billing/billing-staff-area.api';
import { DocumentFileActions } from './staff-area-panels';
import { ActionStatus, useStaffAction } from './use-staff-action';
import { useBillingActions } from './billing-actions';

const STATUSES: Array<{ value: BillingDocumentStatus | ''; label: string }> = [
  { value: 'issued', label: 'Issued' },
  { value: '', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'paid', label: 'Paid' },
  { value: 'void', label: 'Void' },
];

/** TASK-009: every top-up, catch-up top-up, bill and credit note, with run and void. */
export function DocumentsPanel({ ops }: { ops: BillingOperationsApi }) {
  const fid = useId();
  const [status, setStatus] = useState<BillingDocumentStatus | ''>('issued');
  const [documents, setDocuments] = useState<BillingDocumentVM[]>();
  const [voiding, setVoiding] = useState<string>();
  const [recording, setRecording] = useState<string>();
  const { busy, error, notice, run } = useStaffAction();
  // Recording a payment is day-to-day work; running and voiding bills is month end.
  const { operate: canRecord, close: canClose } = useBillingActions();

  const load = useCallback(
    async (next: BillingDocumentStatus | '') => {
      const result = await run(() => ops.documents(next || undefined), {
        fallback: 'Could not load bills and top-ups.',
        keepMessages: true,
      });
      if (result) setDocuments(result.documents);
    },
    [ops, run],
  );

  useEffect(() => {
    void load(status);
  }, [load, status]);

  async function runBilling() {
    const result = await run(() => ops.runBilling(), {
      fallback: 'Could not run monthly billing.',
      done: 'Monthly billing ran. New drafts and top-ups are listed below.',
    });
    if (result !== undefined) await load(status);
  }

  async function voidDocument(event: FormEvent<HTMLFormElement>, documentId: string) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    const result = await run(() => ops.voidDocument(documentId, reason), {
      fallback: 'Could not void this document.',
      done: 'Document voided.',
    });
    if (result) {
      setVoiding(undefined);
      await load(status);
    }
  }

  async function recordPayment(
    event: FormEvent<HTMLFormElement>,
    document: BillingDocumentVM,
  ) {
    event.preventDefault();
    const externalReference = String(
      new FormData(event.currentTarget).get('reference') ?? '',
    ).trim();
    const result = await run(
      async () => {
        const quote = await ops.quoteDocumentPayment(
          document.familyId,
          document.id,
          document.currency,
        );
        if (
          quote.items.length !== 1 ||
          quote.items[0]?.id !== document.id ||
          quote.totalMinor !== document.outstandingMinor
        ) {
          throw new ApiHttpError(
            409,
            'The current quote differs from this bill. Refresh the list and review the family balance.',
          );
        }
        return ops.recordDocumentPayment(document.familyId, {
          documentId: document.id,
          currency: document.currency,
          quoteVersion: quote.quoteVersion,
          amountMinor: document.outstandingMinor,
          externalReference,
        });
      },
      {
        fallback: 'Could not record the payment.',
        done: 'Payment received and recorded.',
      },
    );
    if (result) {
      setRecording(undefined);
      await load(status);
    }
  }

  return (
    <section aria-labelledby="documents-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="documents-heading" className="text-base font-semibold tracking-tight">
          Bills and top-ups
        </h2>
        {canClose && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void runBilling()}
          >
            Run monthly billing now
          </Button>
        )}
      </div>
      <ActionStatus error={error} notice={notice} />
      <AdminTableCard
        loading={busy}
        loadingLabel="Loading bills and top-ups"
        toolbar={
          <FilterDropdown
            group={{
              label: 'Status',
              value: status || 'all',
              options: STATUSES.map(({ value, label }) => ({
                value: value || 'all',
                label,
              })),
              onChange: (value) => {
                setStatus(value === 'all' ? '' : (value as BillingDocumentStatus));
                setRecording(undefined);
                setVoiding(undefined);
              },
            }}
          />
        }
      >
        <Table className={ADMIN_TABLE_CLASS} aria-label="Bills and top-ups">
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              {['Document', 'Family', 'Period', 'Status', 'Total', 'Actions'].map(
                (label) => (
                  <TableHead key={label} className={ADMIN_TABLE_HEAD_CLASS}>
                    {label}
                  </TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {documents?.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="py-10 text-center text-muted-foreground"
                >
                  No documents match.
                </TableCell>
              </TableRow>
            )}
            {documents?.map((document) => (
              <TableRow key={document.id}>
                <TableCell className="font-medium">
                  {document.number != null ? `#${document.number} · ` : ''}
                  {DOCUMENT_KIND_LABELS[document.kind]}
                </TableCell>
                <TableCell>{document.familyName ?? 'Family'}</TableCell>
                <TableCell>{document.periodMonth}</TableCell>
                <TableCell className="capitalize">
                  {document.status}
                  {document.dueDate && (
                    <div className="text-xs text-muted-foreground">
                      Due {document.dueDate}
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  {formatMinor(document.totalDueMinor, document.currency)}
                  {document.outstandingMinor > 0 && document.status === 'issued' && (
                    <div className="text-xs text-muted-foreground">
                      {formatMinor(document.outstandingMinor, document.currency)}{' '}
                      outstanding
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-2">
                    {/* TASK-009: PDF and resend; the staff-area calls exist on the full screen's ops. */}
                    {'documentPdf' in ops && (
                      <DocumentFileActions
                        ops={ops as BillingStaffOps}
                        documentId={document.id}
                        status={document.status}
                        kind={document.kind}
                        fileName={`${document.kind.replace(/_/g, '-')}-${document.number ?? 'draft'}-${document.periodMonth}.pdf`}
                      />
                    )}
                    {canRecord &&
                      document.status === 'issued' &&
                      document.outstandingMinor > 0 &&
                      (recording === document.id ? (
                        <form
                          className={adminFieldRowClass}
                          onSubmit={(event) => void recordPayment(event, document)}
                        >
                          <AdminField
                            id={`${fid}-recordPayment-reference`}
                            label="External transaction reference"
                            required
                          >
                            <Input
                              id={`${fid}-recordPayment-reference`}
                              name="reference"
                              required
                              minLength={2}
                              maxLength={200}
                            />
                          </AdminField>
                          <AdminSubmitButton pending={busy} size="sm">
                            Record{' '}
                            {formatMinor(document.outstandingMinor, document.currency)}{' '}
                            received
                          </AdminSubmitButton>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => setRecording(undefined)}
                          >
                            Cancel
                          </Button>
                        </form>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setRecording(document.id);
                            setVoiding(undefined);
                          }}
                        >
                          Mark payment received…
                        </Button>
                      ))}
                    {canClose &&
                      (document.status === 'draft' || document.status === 'issued') &&
                      (voiding === document.id ? (
                        <form
                          className={adminFieldRowClass}
                          onSubmit={(event) => void voidDocument(event, document.id)}
                        >
                          <AdminField
                            id={`${fid}-voidDocument-reason`}
                            label="Reason for voiding"
                            required
                          >
                            <Input
                              id={`${fid}-voidDocument-reason`}
                              name="reason"
                              required
                              minLength={3}
                              maxLength={1000}
                            />
                          </AdminField>
                          <AdminSubmitButton
                            pending={busy}
                            size="sm"
                            variant="destructive"
                          >
                            Void
                          </AdminSubmitButton>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setVoiding(undefined)}
                          >
                            Cancel
                          </Button>
                        </form>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setVoiding(document.id);
                            setRecording(undefined);
                          }}
                        >
                          Void…
                        </Button>
                      ))}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </AdminTableCard>
    </section>
  );
}
