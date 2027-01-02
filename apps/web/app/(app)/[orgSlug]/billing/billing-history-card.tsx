'use client';

import * as React from 'react';
import type {
  BillingDocumentVM,
  FamilyBillingAccountVM,
  FamilyRefundRequestVM,
} from '@iconicedu/shared-types';
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from '@iconicedu/ui-web';
import {
  DOCUMENT_KIND_LABELS,
  PAYMENT_ORIGIN_LABELS,
  PAYMENT_STATUS_LABELS,
  REFUND_STATUS_LABELS,
  formatMinor,
  type familyBillingApi,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { BILLING_SECTION, formatDate } from './billing-ui';
import { CreditHistory } from './credit-history-card';
import { FamilyStatement } from './family-statement-card';

const DOCUMENT_STATUS_LABELS: Record<BillingDocumentVM['status'], string> = {
  draft: 'Draft',
  issued: 'To pay',
  paid: 'Paid',
  void: 'Cancelled',
};

/**
 * Everything a family looks up now and then, one tab each (ADR-041). A tab reads its
 * own data when it opens, so Billing never waits for it.
 */
export function BillingHistoryCard({
  api,
  familyId,
  account,
  refunds,
}: {
  api: Pick<
    ReturnType<typeof familyBillingApi>,
    'creditHistory' | 'statement' | 'statementPdf'
  >;
  familyId: string;
  account: FamilyBillingAccountVM;
  refunds: FamilyRefundRequestVM[];
}) {
  const headingId = React.useId();
  const { currency } = account;
  const money = (minor: number) => formatMinor(minor, currency);
  return (
    <section aria-labelledby={headingId} className={BILLING_SECTION}>
      <h2 id={headingId} className="text-base font-semibold">
        History
      </h2>
      <Tabs defaultValue="bills" className="mt-3">
        <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <TabsList>
            <TabsTrigger value="bills">Bills</TabsTrigger>
            <TabsTrigger value="payments">Payments</TabsTrigger>
            <TabsTrigger value="lessons">Lessons paid</TabsTrigger>
            <TabsTrigger value="refunds">Refunds</TabsTrigger>
            <TabsTrigger value="statements">Statements</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="bills">
          <HistoryList
            empty="No bills yet."
            rows={account.documents.map((document) => ({
              id: document.id,
              title: `${DOCUMENT_KIND_LABELS[document.kind]}${
                document.number === null ? '' : ` #${document.number}`
              }`,
              detail: document.dueDate ? `Due ${formatDate(document.dueDate)}` : '',
              amount: money(
                document.kind === 'credit_note'
                  ? -document.subtotalMinor
                  : document.totalDueMinor,
              ),
              status:
                // Money given back is never "To pay".
                document.kind === 'credit_note' && document.status === 'issued'
                  ? 'Credited'
                  : (DOCUMENT_STATUS_LABELS[document.status] ?? document.status),
            }))}
          />
        </TabsContent>
        <TabsContent value="payments">
          <HistoryList
            empty="No payments yet."
            rows={account.payments.map((payment) => ({
              id: payment.id,
              title: PAYMENT_ORIGIN_LABELS[payment.origin] ?? 'Payment',
              detail: formatDate(payment.paidAt ?? payment.createdAt),
              amount: money(payment.amountMinor),
              status: PAYMENT_STATUS_LABELS[payment.status],
            }))}
          />
        </TabsContent>
        <TabsContent value="lessons">
          <CreditHistory
            load={api.creditHistory}
            familyId={familyId}
            currency={currency}
          />
        </TabsContent>
        <TabsContent value="refunds">
          <HistoryList
            empty="No refunds."
            rows={refunds.map((refund) => ({
              id: refund.id,
              title: 'Refund of unused credit',
              detail: formatDate(refund.createdAt),
              amount: money(refund.amountMinor),
              status: REFUND_STATUS_LABELS[refund.status],
            }))}
          />
        </TabsContent>
        <TabsContent value="statements">
          <FamilyStatement
            load={api.statement}
            download={api.statementPdf}
            familyId={familyId}
            currency={currency}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}

function HistoryList({
  rows,
  empty,
}: {
  rows: Array<{
    id: string;
    title: string;
    detail: string;
    amount: string;
    status: string;
  }>;
  empty: string;
}) {
  if (!rows.length) return <p className="py-4 text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => (
        <li key={row.id} className="flex items-center justify-between gap-4 py-3 text-sm">
          <div className="min-w-0">
            <p className="font-medium">{row.title}</p>
            {row.detail ? (
              <p className="text-xs text-muted-foreground">{row.detail}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="tabular-nums">{row.amount}</span>
            <Badge variant="secondary">{row.status}</Badge>
          </div>
        </li>
      ))}
    </ul>
  );
}
