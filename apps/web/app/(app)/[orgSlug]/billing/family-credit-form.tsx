'use client';

import * as React from 'react';
import {
  OFFER_COPY,
  offerPercent,
  topUpBonusMinor,
  type FamilyBillingAccountVM,
  type FamilyOffersVM,
} from '@iconicedu/shared-types';
import { Button, Input, Label, Loader2 } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';

const toMajor = (minor: number) => String(minor / 100);

/**
 * Add credit any time, like topping up a prepaid balance: quick amounts
 * suggested from the family's weekly lessons, or any amount within the
 * organization's limits. What it comes to is shown before paying, and the
 * payment form opens right under it.
 */
export function AddCreditForm({
  account,
  busy,
  onAddCredit,
  bonus,
  paying = false,
  cardOptions,
}: {
  account: FamilyBillingAccountVM;
  busy: string | null;
  onAddCredit: (amountMinor: number) => void;
  /** ADR-024: extra credit on a large enough top-up, once a month. */
  bonus?: FamilyOffersVM['topUpBonus'];
  /** The payment form is open under this one, so the amount is settled. */
  paying?: boolean;
  /** What paying also sets up; it makes way for the payment form. */
  cardOptions?: React.ReactNode;
}) {
  const limits = account.creditLimits;
  const presets = limits?.presetsMinor ?? [];
  const [custom, setCustom] = React.useState('');
  const [selected, setSelected] = React.useState<number | 'other'>(
    presets[1] ?? presets[0] ?? 'other',
  );
  const [missing, setMissing] = React.useState(false);
  if (!limits) return null;
  const money = (minor: number) => formatMinor(minor, account.currency);
  const id = `credit-amount-${account.currency}`;
  const amount =
    selected === 'other'
      ? custom
        ? parseMajorToMinor(custom, account.currency)
        : null
      : selected;
  const valid =
    amount !== null && amount >= limits.topUpMinMinor && amount <= limits.topUpMaxMinor;
  const earns = (minor: number) =>
    Boolean(bonus && !bonus.usedThisMonth && minor >= bonus.minAmountMinor);
  const range = `${money(limits.topUpMinMinor)} to ${money(limits.topUpMaxMinor)}`;
  const showError = missing && selected === 'other' && !valid;

  const weeks = (minor: number) => {
    if (limits.weeklyLessonsMinor <= 0) return null;
    const count = Math.floor(minor / limits.weeklyLessonsMinor);
    return count < 1 ? null : `About ${count} ${count === 1 ? 'week' : 'weeks'}`;
  };
  const choose = (value: number | 'other') => {
    setSelected(value);
    setMissing(false);
  };
  const tile = (value: number | 'other', label: string, note: string | null) => (
    <button
      key={value}
      type="button"
      aria-pressed={selected === value}
      aria-label={label}
      disabled={busy !== null}
      onClick={() => choose(value)}
      className={cn(
        'flex min-h-20 cursor-pointer flex-col items-start justify-center gap-1 rounded-2xl border bg-background px-4 py-3 text-left transition-colors outline-none hover:border-primary/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-60',
        selected === value && 'border-primary ring-1 ring-primary',
      )}
    >
      <span className="text-lg font-semibold tracking-tight tabular-nums">{label}</span>
      {typeof value === 'number' && earns(value) ? (
        <span className="rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-medium text-primary">
          +{offerPercent(bonus!.basisPoints)} extra
        </span>
      ) : note ? (
        <span className="text-xs text-muted-foreground">{note}</span>
      ) : null}
    </button>
  );

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (busy !== null) return;
        if (valid) return onAddCredit(amount);
        setMissing(true);
        document.getElementById(id)?.focus();
      }}
    >
      {paying ? null : (
        <>
          <div
            className="grid grid-cols-2 gap-3 sm:grid-cols-4"
            role="group"
            aria-label="Amount to add"
          >
            {presets.map((preset) => tile(preset, money(preset), weeks(preset)))}
            {tile('other', 'Other', 'Any amount')}
          </div>
          {selected === 'other' ? (
            <div className="flex flex-col gap-1.5 sm:max-w-xs">
              <Label htmlFor={id}>Other amount</Label>
              <Input
                id={id}
                inputMode="decimal"
                placeholder={toMajor(limits.topUpMinMinor)}
                value={custom}
                aria-invalid={showError || undefined}
                aria-describedby={`${id}-range`}
                onChange={(event) => setCustom(event.target.value)}
              />
              <p
                id={`${id}-range`}
                role={showError ? 'alert' : undefined}
                className={cn(
                  'text-xs',
                  showError ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {showError ? `Enter an amount from ${range}.` : range}
              </p>
            </div>
          ) : null}
          {limits.weeklyLessonsMinor > 0 ? (
            <p className="text-sm text-muted-foreground">
              Your weekly lessons cost {money(limits.weeklyLessonsMinor)}.
            </p>
          ) : null}
          {bonus ? (
            <p role="status" className="text-sm text-muted-foreground">
              {OFFER_COPY.topUpBonus(bonus, valid ? amount : null, money)}
            </p>
          ) : null}
        </>
      )}
      {valid ? (
        <dl className="rounded-2xl border border-border px-4 py-1 text-sm">
          <Row label="Lesson credit" value={money(amount)} />
          {earns(amount) ? (
            <Row
              label={`${bonus!.label}, free`}
              value={`+${money(topUpBonusMinor(amount, bonus!.basisPoints))}`}
            />
          ) : null}
          <div className="flex items-baseline justify-between gap-4 border-t border-border py-3 text-base font-semibold">
            <dt>Total due</dt>
            <dd className="tabular-nums">{money(amount)}</dd>
          </div>
        </dl>
      ) : null}
      {paying ? null : cardOptions}
      {paying ? null : (
        <Button
          type="submit"
          size="lg"
          // A bill to pay comes first on the page, and keeps the strongest button.
          variant={account.totalDueMinor > 0 ? 'outline' : 'default'}
          className="sm:self-end"
          disabled={busy !== null}
        >
          {busy === 'credit' ? <Loader2 className="size-4 animate-spin" /> : null}
          Continue to payment
        </Button>
      )}
    </form>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  );
}
