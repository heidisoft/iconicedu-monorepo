'use client';

import * as React from 'react';
import type { FamilyBillingAccountVM, FamilyOffersVM } from '@iconicedu/shared-types';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Loader2,
} from '@iconicedu/ui-web';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';

const toMajor = (minor: number) => String(minor / 100);

/** The top-up bonus line under the amount (ADR-024). Rounded half up, as the API pays it. */
export function topUpBonusText(
  bonus: NonNullable<FamilyOffersVM['topUpBonus']>,
  amountMinor: number | null,
  money: (minor: number) => string,
) {
  const percent = `${Number((bonus.basisPoints / 100).toFixed(2))}%`;
  if (bonus.usedThisMonth)
    return `You have had this month’s ${bonus.label.toLowerCase()}. Top up next month to get ${percent} extra again.`;
  if (amountMinor !== null && amountMinor >= bonus.minAmountMinor) {
    const extra = Math.floor((amountMinor * bonus.basisPoints + 5_000) / 10_000);
    return `${bonus.label}: you get ${money(extra)} extra credit with this top-up.`;
  }
  return `${bonus.label}: add ${money(bonus.minAmountMinor)} or more to get ${percent} extra credit, once a month.`;
}

/**
 * Add credit any time, like topping up a prepaid balance: quick amounts
 * suggested from the family's weekly lessons, or any amount within the
 * organization's limits, paid through Stripe Checkout.
 */
export function AddCreditCard({
  account,
  busy,
  onAddCredit,
  bonus,
}: {
  account: FamilyBillingAccountVM;
  busy: string | null;
  onAddCredit: (amountMinor: number) => void;
  /** ADR-024: extra credit on a large enough top-up, once a month. */
  bonus?: FamilyOffersVM['topUpBonus'];
}) {
  const limits = account.creditLimits;
  const [custom, setCustom] = React.useState('');
  const [selected, setSelected] = React.useState<number | null>(
    limits?.presetsMinor[1] ?? limits?.presetsMinor[0] ?? null,
  );
  if (!limits) return null;
  const money = (minor: number) => formatMinor(minor, account.currency);
  const customMinor = custom ? parseMajorToMinor(custom, account.currency) : null;
  const amount = custom ? customMinor : selected;
  const outOfRange =
    amount !== null && (amount < limits.topUpMinMinor || amount > limits.topUpMaxMinor);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add credit</CardTitle>
        <CardDescription>
          Lessons are paid from credit first, so a monthly top-up is only needed when
          credit runs short.
          {limits.weeklyLessonsMinor > 0
            ? ` Your weekly lessons cost ${money(limits.weeklyLessonsMinor)}.`
            : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Amount to add">
          {limits.presetsMinor.map((preset) => (
            <Button
              key={preset}
              type="button"
              size="sm"
              variant={!custom && selected === preset ? 'default' : 'outline'}
              aria-pressed={!custom && selected === preset}
              onClick={() => {
                setCustom('');
                setSelected(preset);
              }}
            >
              {money(preset)}
            </Button>
          ))}
        </div>
        <div className="flex flex-col gap-1 sm:max-w-xs">
          <Label htmlFor={`credit-amount-${account.currency}`}>Other amount</Label>
          <Input
            id={`credit-amount-${account.currency}`}
            inputMode="decimal"
            placeholder={toMajor(limits.topUpMinMinor)}
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {money(limits.topUpMinMinor)} to {money(limits.topUpMaxMinor)}
          </p>
        </div>
        {bonus ? (
          <p role="status" className="text-sm text-muted-foreground">
            {topUpBonusText(bonus, amount !== null && !outOfRange ? amount : null, money)}
          </p>
        ) : null}
        <Button
          className="self-start"
          disabled={busy !== null || amount === null || outOfRange}
          onClick={() => amount !== null && onAddCredit(amount)}
        >
          {busy === 'credit' ? <Loader2 className="size-4 animate-spin" /> : null}
          {amount !== null && !outOfRange ? `Add ${money(amount)}` : 'Add credit'}
        </Button>
      </CardContent>
    </Card>
  );
}
