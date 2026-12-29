'use client';

import * as React from 'react';
import { ChevronDown, PiggyBank } from 'lucide-react';
import {
  BILLING_COPY,
  LESSON_CREDIT_EXPLAINER,
  LESSON_CREDIT_SAFETY_COPY,
  type FamilyBillingAccountVM,
  type FamilyBillingClassroomVM,
  type FamilyOffersVM,
} from '@iconicedu/shared-types';
import { Button, Input, Label, Textarea } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { BILLING_SECTION, SectionIcon } from './billing-ui';
import { AddCreditForm } from './family-credit-form';

type Panel = 'how' | 'refund';

/** Whole lessons the credit covers at the average price now; null when nothing is priced. */
function lessonsCovered(creditMinor: number, classrooms: FamilyBillingClassroomVM[]) {
  const prices = classrooms
    .filter((row) => row.status === 'active' && row.paymentOption === 'lesson_credit')
    .map((row) => row.lessonPriceMinor ?? 0)
    .filter((price) => price > 0);
  if (!prices.length) return null;
  return Math.floor(
    creditMinor / (prices.reduce((sum, price) => sum + price, 0) / prices.length),
  );
}

/**
 * The family's lesson credit (ADR-041): the balance and one sentence on what it is.
 * Adding more is right there; how it works and asking for it back open when asked for.
 */
export function LessonCreditCard({
  account,
  classrooms,
  onlinePayments,
  busy,
  bonus,
  payment,
  cardOptions,
  onAddCredit,
  onRefund,
}: {
  account: FamilyBillingAccountVM;
  /** Only this account's currency. */
  classrooms: FamilyBillingClassroomVM[];
  onlinePayments: boolean;
  busy: string | null;
  bonus?: FamilyOffersVM['topUpBonus'];
  /** The payment form for credit being added. */
  payment?: React.ReactNode;
  /** What paying also sets up, above the button that starts it. */
  cardOptions?: React.ReactNode;
  onAddCredit: (amountMinor: number) => void;
  onRefund: (amountMinor: number, reason: string) => void;
}) {
  const headingId = React.useId();
  const panelId = React.useId();
  const [panel, setPanel] = React.useState<Panel | null>(null);
  const money = (minor: number) => formatMinor(minor, account.currency);
  const usableMinor = account.availableCreditMinor + account.promoCreditMinor;
  const paysAhead = classrooms.some((row) => row.paymentOption === 'lesson_credit');
  const canAdd = onlinePayments && !!account.creditLimits;
  const canRefund = account.availableCreditMinor > 0;
  if (!paysAhead && !canAdd && !usableMinor && !account.reservedCreditMinor) return null;
  const covered = lessonsCovered(usableMinor, classrooms);

  const toggle = (value: Panel, label: string) => (
    <Button
      size="sm"
      variant="ghost"
      className="text-muted-foreground first:-ml-3"
      aria-expanded={panel === value}
      aria-controls={panelId}
      onClick={() => setPanel((open) => (open === value ? null : value))}
    >
      {label}
      <ChevronDown
        aria-hidden
        className={cn('size-4 transition-transform', panel === value && 'rotate-180')}
      />
    </Button>
  );

  return (
    <section aria-labelledby={headingId} className={BILLING_SECTION}>
      <div className="flex items-start gap-4">
        <SectionIcon icon={PiggyBank} tone="bg-accent-lime text-accent-lime-foreground" />
        <div className="min-w-0">
          <h2 id={headingId} className="text-base font-semibold">
            Lesson credit
          </h2>
          <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
            {money(usableMinor)}
          </p>
          {covered ? (
            <p className="text-sm text-muted-foreground">
              Enough for about {covered} {covered === 1 ? 'lesson' : 'lessons'}
            </p>
          ) : null}
        </div>
      </div>
      <p className="mt-4 text-sm text-muted-foreground">{BILLING_COPY.credit}</p>
      {account.reservedCreditMinor > 0 || account.promoCreditMinor > 0 ? (
        <dl className="mt-3 divide-y divide-border text-sm">
          {account.reservedCreditMinor > 0 ? (
            <Figure
              label="Set aside for lessons already booked"
              value={money(account.reservedCreditMinor)}
            />
          ) : null}
          {account.promoCreditMinor > 0 ? (
            <>
              <Figure
                label="Credit you paid for"
                value={money(account.availableCreditMinor)}
              />
              <Figure
                label="Free credit from the academy (can’t be refunded)"
                value={money(account.promoCreditMinor)}
              />
            </>
          ) : null}
        </dl>
      ) : null}
      {canAdd ? (
        <div className="mt-6 flex flex-col gap-4">
          <h3 className="text-sm font-semibold">Add credit</h3>
          <AddCreditForm
            account={account}
            busy={busy}
            onAddCredit={onAddCredit}
            bonus={bonus}
            paying={Boolean(payment)}
            cardOptions={cardOptions}
          />
          {payment}
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-1 empty:hidden">
        {canAdd || paysAhead ? toggle('how', 'How credit works') : null}
        {canRefund ? toggle('refund', 'Get a refund') : null}
      </div>
      <div id={panelId} className="mt-3 rounded-2xl bg-muted/50 p-4 empty:hidden">
        {panel === 'how' ? (
          <>
            <h3 className="text-sm font-medium">{LESSON_CREDIT_EXPLAINER.title}</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {LESSON_CREDIT_EXPLAINER.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
              <li>Credit never expires. {LESSON_CREDIT_SAFETY_COPY.refund}</li>
            </ul>
          </>
        ) : panel === 'refund' ? (
          <RefundForm
            account={account}
            busy={busy}
            onRefund={(amountMinor, reason) => {
              onRefund(amountMinor, reason);
              setPanel(null);
            }}
          />
        ) : null}
      </div>
    </section>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="shrink-0 font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function RefundForm({
  account,
  busy,
  onRefund,
}: {
  account: FamilyBillingAccountVM;
  busy: string | null;
  onRefund: (amountMinor: number, reason: string) => void;
}) {
  const [amount, setAmount] = React.useState('');
  const [reason, setReason] = React.useState('');
  const amountMinor = parseMajorToMinor(amount, account.currency);
  const tooMuch = amountMinor !== null && amountMinor > account.availableCreditMinor;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Ask the academy to send back up to{' '}
        {formatMinor(account.availableCreditMinor, account.currency)} of credit you paid
        for and haven’t used.
      </p>
      <div className="flex flex-col gap-1.5 sm:max-w-xs">
        <Label htmlFor={`refund-${account.currency}`}>Amount</Label>
        <Input
          id={`refund-${account.currency}`}
          inputMode="decimal"
          value={amount}
          aria-invalid={tooMuch || undefined}
          onChange={(event) => setAmount(event.target.value)}
        />
        {tooMuch ? (
          <p role="alert" className="text-xs text-destructive">
            You can ask for up to{' '}
            {formatMinor(account.availableCreditMinor, account.currency)}.
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`refund-reason-${account.currency}`}>Reason (optional)</Label>
        <Textarea
          id={`refund-reason-${account.currency}`}
          maxLength={1000}
          rows={2}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <Button
        className="self-start"
        disabled={busy !== null || !amountMinor || tooMuch}
        onClick={() => onRefund(amountMinor!, reason.trim())}
      >
        Request refund
      </Button>
    </div>
  );
}
