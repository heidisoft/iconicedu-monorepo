'use client';

import { useState, type FormEvent } from 'react';
import {
  describeFamilyPricingRule,
  familyHourlyMinor,
  familyPricingMethodLabel,
  FAMILY_PRICING_METHODS,
} from '@iconicedu/shared-types';
import type {
  FamilyPricingMethod,
  FamilyPricingRuleVersionsVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input, Label } from '@iconicedu/ui-web';
import { AdminNativeSelect } from '@iconicedu/web/components/admin/admin-form';
import { CalendarClock, Pencil } from 'lucide-react';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';

/** What staff chose for a tutor level (ADR-035): a rule, or `none` to remove the override. */
export type FamilyPricingChoice = {
  method: FamilyPricingMethod | 'none';
  amount: number;
  effectiveFrom: string;
  reason: string;
};

function dayAfter(days: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** An amount as typed: basis points for a percentage, minor units otherwise; null when invalid. */
function parseAmount(method: FamilyPricingMethod, raw: string, currency: string) {
  const text = raw.trim();
  if (method === 'plus_percent')
    return /^\d+(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : null;
  return parseMajorToMinor(text, currency);
}

/**
 * A tutor's family pricing override, for all subjects or one (ADR-035): one
 * rule with a method, which staff can switch or remove. Without one, the
 * subject's or academy's rule applies. Amounts are in the billing currency.
 */
export function FamilyPricingRow({
  id,
  title,
  detail,
  rule,
  currency,
  tutorPayMinor,
  canEdit,
  busy,
  editing,
  onToggle,
  onSubmit,
  onError,
}: {
  id: string;
  title: string;
  detail?: string | null;
  rule: FamilyPricingRuleVersionsVM | undefined;
  currency: string;
  /** The tutor's pay for an hour in the billing currency, for the worked example. */
  tutorPayMinor?: number | null;
  canEdit: boolean;
  busy: boolean;
  editing: boolean;
  onToggle: () => void;
  onSubmit: (choice: FamilyPricingChoice) => void;
  onError: (message: string) => void;
}) {
  const current = rule?.current ?? null;
  const upcoming = rule?.upcoming ?? null;
  const money = (minor: number) => formatMinor(minor, currency);
  const [method, setMethod] = useState<FamilyPricingMethod | 'none'>(
    current?.method ?? 'plus_percent',
  );
  const [amountText, setAmountText] = useState('');

  const typed =
    method === 'none' || !amountText ? null : parseAmount(method, amountText, currency);
  const example =
    method !== 'none' && typed !== null && tutorPayMinor
      ? familyHourlyMinor({ method, amount: typed }, tutorPayMinor)
      : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const effectiveFrom = String(data.get('effectiveFrom') ?? '');
    const reason = String(data.get('reason') ?? '').trim();
    if (method === 'none') {
      onSubmit({ method, amount: 0, effectiveFrom, reason });
      return;
    }
    const amount = parseAmount(method, String(data.get('amount') ?? ''), currency);
    if (amount === null || (method === 'fixed_rate' && amount === 0)) {
      onError(
        method === 'plus_percent'
          ? 'Enter the percentage as a number, like 20.'
          : method === 'fixed_rate'
            ? 'Enter the hourly rate as an amount above 0, like 25.00.'
            : 'Enter the amount, like 5.00.',
      );
      return;
    }
    onSubmit({ method, amount, effectiveFrom, reason });
  };

  return (
    <li className={editing ? 'bg-muted/30 px-4 py-4 sm:px-5' : 'px-4 py-4 sm:px-5'}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{title}</p>
            <Badge
              variant={current ? 'secondary' : 'outline'}
              className="font-normal text-muted-foreground"
            >
              {current ? 'Tutor override' : 'Subject or academy rule'}
            </Badge>
          </div>
          {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
          {upcoming ? (
            <p className="inline-flex items-center gap-1.5 pt-1 text-xs text-muted-foreground">
              <CalendarClock className="size-3.5" aria-hidden />
              {upcoming.method === 'none'
                ? `Override removed from ${upcoming.effectiveFrom}`
                : `Changes to ${describeFamilyPricingRule(upcoming, currency, money)} from ${upcoming.effectiveFrom}`}
            </p>
          ) : null}
        </div>
        <div className="text-right">
          <p className="text-sm font-semibold tabular-nums">
            {current
              ? describeFamilyPricingRule(current, currency, money)
              : 'No override'}
          </p>
        </div>
        {canEdit ? (
          <Button
            size="sm"
            variant={editing ? 'secondary' : 'outline'}
            aria-expanded={editing}
            aria-controls={`family-pricing-form-${id}`}
            onClick={onToggle}
          >
            <Pencil aria-hidden />
            {current ? 'Change' : 'Override'}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          id={`family-pricing-form-${id}`}
          aria-label={`Family pricing for ${title}`}
          className="mt-4 space-y-4 rounded-lg border border-border/60 bg-background p-4"
          onSubmit={submit}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`family-pricing-method-${id}`}>Families pay</Label>
              <AdminNativeSelect
                id={`family-pricing-method-${id}`}
                name="method"
                value={method}
                onChange={(event) =>
                  setMethod(event.target.value as FamilyPricingMethod | 'none')
                }
              >
                {FAMILY_PRICING_METHODS.map((option) => (
                  <option key={option} value={option}>
                    {familyPricingMethodLabel(option, currency)}
                  </option>
                ))}
                {current ? (
                  <option value="none">
                    Remove override: use the subject or academy rule
                  </option>
                ) : null}
              </AdminNativeSelect>
            </div>
            {method === 'none' ? null : (
              <div className="space-y-1.5">
                <Label htmlFor={`family-pricing-amount-${id}`}>
                  {method === 'plus_percent'
                    ? 'Percentage'
                    : method === 'fixed_rate'
                      ? `Per hour (${currency})`
                      : `Per lesson (${currency})`}
                </Label>
                <Input
                  id={`family-pricing-amount-${id}`}
                  name="amount"
                  inputMode="decimal"
                  placeholder={
                    method === 'plus_percent'
                      ? '20'
                      : method === 'fixed_rate'
                        ? '25.00'
                        : '5.00'
                  }
                  required
                  value={amountText}
                  onChange={(event) => setAmountText(event.target.value)}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`family-pricing-from-${id}`}>Takes effect on</Label>
              <Input
                id={`family-pricing-from-${id}`}
                name="effectiveFrom"
                type="date"
                required
                min={dayAfter(1)}
                defaultValue={dayAfter(7)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`family-pricing-reason-${id}`}>Reason</Label>
              <Input
                id={`family-pricing-reason-${id}`}
                name="reason"
                required
                maxLength={500}
              />
            </div>
          </div>
          {example !== null && tutorPayMinor ? (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {`Tutor ${money(tutorPayMinor)} an hour → families pay ${money(example)} for a one-hour lesson; the academy keeps ${money(example - tutorPayMinor)}.`}
              {example < tutorPayMinor ? ' This is below the tutor’s pay.' : ''}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onToggle}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              Save family pricing
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
