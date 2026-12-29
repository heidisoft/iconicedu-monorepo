'use client';

import * as React from 'react';
import { CheckCircle2, Receipt } from 'lucide-react';
import {
  BILLING_COPY,
  nextAutopayCharge,
  type FamilyBillingAccountVM,
  type FamilyPaymentSelection,
} from '@iconicedu/shared-types';
import { Button, Loader2 } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { BILLING_SECTION, formatDate, localToday, SectionIcon } from './billing-ui';

const FIRST_ITEMS = 4;

/** Nothing owed. */
export function PaidUpCard() {
  return (
    <section className="flex min-w-0 flex-wrap items-center gap-4 rounded-3xl bg-primary-subtle px-5 py-4 sm:px-6">
      <SectionIcon icon={CheckCircle2} tone="bg-card text-primary" />
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="text-lg font-semibold tracking-tight">{BILLING_COPY.paidUp}</h2>
        <p className="text-sm text-accent-foreground">{BILLING_COPY.paidUpNote}</p>
      </div>
    </section>
  );
}

/**
 * The first thing on Billing (ADR-041): whether anything is owed, by when, one button
 * to pay it, and what it is for. A notice's items are marked and can be paid alone.
 */
export function BillingStatusCard({
  account,
  onlinePayments,
  busy,
  preselectedItemIds,
  payment,
  cardOptions,
  onPay,
}: {
  account: FamilyBillingAccountVM;
  onlinePayments: boolean;
  busy: string | null;
  preselectedItemIds: string[];
  /** The open payment form; the pay buttons make way for it. */
  payment?: React.ReactNode;
  /** What paying also sets up, for every pay button here. */
  cardOptions?: React.ReactNode;
  onPay: (selection: FamilyPaymentSelection) => void;
}) {
  const headingId = React.useId();
  const money = (minor: number) => formatMinor(minor, account.currency);
  const items = account.openItems;
  const preselected = items.filter((item) => preselectedItemIds.includes(item.id));
  const [showAll, setShowAll] = React.useState(preselected.length > 0);

  if (!items.length && account.totalDueMinor <= 0) return <PaidUpCard />;

  const today = localToday();
  const dueDate = items.map((item) => item.dueDate).sort()[0];
  const card = account.savedCard;
  const charge =
    onlinePayments && card?.autopay && !card.autopayPaused
      ? nextAutopayCharge(items, today)
      : null;
  const shown = showAll ? items : items.slice(0, FIRST_ITEMS);

  return (
    <section aria-labelledby={headingId} className={BILLING_SECTION}>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <SectionIcon
            icon={Receipt}
            tone="bg-accent-peach text-accent-peach-foreground"
          />
          <div className="min-w-0">
            <h2
              id={headingId}
              className="text-xl font-semibold tracking-tight sm:text-2xl"
            >
              {BILLING_COPY.toPay(money(account.totalDueMinor))}
            </h2>
            {dueDate ? (
              <p
                className={cn(
                  'mt-1 text-sm',
                  dueDate < today ? 'font-medium text-warning' : 'text-muted-foreground',
                )}
              >
                {BILLING_COPY.due(formatDate(dueDate), dueDate < today)}
              </p>
            ) : null}
            {charge ? (
              <p className="mt-1 text-sm text-muted-foreground">
                Autopay takes {money(charge.amountMinor)} from your card{' '}
                {charge.dueNow ? 'within a day' : `on ${formatDate(charge.dueDate)}`}. You
                don’t need to do anything.
              </p>
            ) : null}
          </div>
        </div>
        {onlinePayments && !payment ? (
          <Button
            size="lg"
            className="shrink-0"
            disabled={busy !== null}
            onClick={() => onPay({ payAll: true })}
          >
            {busy === 'pay:all' ? <Loader2 className="size-4 animate-spin" /> : null}
            Pay all due · {money(account.totalDueMinor)}
          </Button>
        ) : null}
      </div>

      {payment ? (
        <div className="mt-5">{payment}</div>
      ) : onlinePayments ? (
        <div className="mt-5 empty:hidden">{cardOptions}</div>
      ) : null}

      {onlinePayments &&
      !payment &&
      preselected.length > 0 &&
      preselected.length < items.length ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          disabled={busy !== null}
          onClick={() => onPay({ itemIds: preselected.map((item) => item.id) })}
        >
          Pay the items from your notice ·{' '}
          {money(preselected.reduce((sum, item) => sum + item.outstandingMinor, 0))}
        </Button>
      ) : null}

      <h3 className="mt-6 text-sm font-medium">What this is for</h3>
      <ul className="mt-2 divide-y divide-border">
        {shown.map((item) => (
          <li
            key={item.id}
            data-preselected={preselectedItemIds.includes(item.id) || undefined}
            className="flex items-center justify-between gap-4 py-3 text-sm data-preselected:rounded-xl data-preselected:bg-primary-subtle data-preselected:px-3"
          >
            <div className="min-w-0">
              <p className="font-medium break-words">{item.description}</p>
              <p className="text-xs text-muted-foreground">
                Due {formatDate(item.dueDate)}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="tabular-nums">{money(item.outstandingMinor)}</span>
              {/* Lessons already taken are part of every payment, so only bills stand alone. */}
              {onlinePayments &&
              !payment &&
              item.kind === 'document' &&
              items.length > 1 ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Pay only ${item.description}`}
                  disabled={busy !== null}
                  onClick={() => onPay({ itemIds: [item.id] })}
                >
                  Pay
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {items.length > FIRST_ITEMS ? (
        <Button
          variant="link"
          className="px-0"
          aria-expanded={showAll}
          onClick={() => setShowAll((open) => !open)}
        >
          {showAll ? 'Show fewer' : `Show all ${items.length}`}
        </Button>
      ) : null}
      {onlinePayments ? null : (
        <p className="mt-3 text-sm text-muted-foreground">
          Your academy takes payment directly. Contact them to pay.
        </p>
      )}
    </section>
  );
}
