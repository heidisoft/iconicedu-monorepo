'use client';

import { useState, type FormEvent } from 'react';
import type {
  TutorMarginVersionVM,
  TutorMarginVersionsVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input, Label } from '@iconicedu/ui-web';
import { AdminNativeSelect } from '@iconicedu/web/components/admin/admin-form';
import { CalendarClock, Pencil } from 'lucide-react';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';

/** What staff chose for a tutor level (ADR-027): a margin, or none to use the subject or academy pricing. */
export type TutorMarginChoice =
  | {
      model: 'fixed' | 'percentage';
      amount: number;
      effectiveFrom: string;
      reason: string;
    }
  | { model: 'none'; effectiveFrom: string; reason: string };

function dayAfter(days: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** "USD 5.00 a lesson" or "20% of the tutor's pay". */
export function describeTutorMargin(margin: TutorMarginVersionVM, currency: string) {
  return margin.unit === 'percentage'
    ? `${margin.amount / 100}% of the tutor's pay`
    : `${formatMinor(margin.amount, currency)} a lesson`;
}

/**
 * The academy's margin for a tutor, or a tutor in one subject (ADR-027), with
 * a form to change it or end it. Margins are in the billing currency.
 */
export function TutorMarginRow({
  id,
  title,
  detail,
  margin,
  currency,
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
  margin: TutorMarginVersionsVM | undefined;
  currency: string;
  canEdit: boolean;
  busy: boolean;
  editing: boolean;
  onToggle: () => void;
  onSubmit: (choice: TutorMarginChoice) => void;
  onError: (message: string) => void;
}) {
  const current = margin?.current ?? null;
  const upcoming = margin?.upcoming ?? null;
  const [model, setModel] = useState<'fixed' | 'percentage' | 'none'>(
    current?.unit ?? 'fixed',
  );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const effectiveFrom = String(data.get('effectiveFrom') ?? '');
    const reason = String(data.get('reason') ?? '').trim();
    if (model === 'none') {
      onSubmit({ model, effectiveFrom, reason });
      return;
    }
    const raw = String(data.get('amount') ?? '').trim();
    const amount =
      model === 'percentage'
        ? /^\d+(\.\d{1,2})?$/.test(raw)
          ? Math.round(Number(raw) * 100)
          : null
        : parseMajorToMinor(raw, currency);
    if (amount === null) {
      onError(
        model === 'percentage'
          ? 'Enter the margin as a percentage, like 20.'
          : 'Enter the margin as an amount, like 5.00.',
      );
      return;
    }
    onSubmit({ model, amount, effectiveFrom, reason });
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
              {current ? "Tutor's margin" : 'Subject or academy pricing'}
            </Badge>
          </div>
          {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
          {upcoming ? (
            <p className="inline-flex items-center gap-1.5 pt-1 text-xs text-muted-foreground">
              <CalendarClock className="size-3.5" aria-hidden />
              Changes to {describeTutorMargin(upcoming, currency)} from{' '}
              {upcoming.effectiveFrom}
            </p>
          ) : null}
        </div>
        <div className="text-right">
          <p className="text-sm font-semibold tabular-nums">
            {current ? describeTutorMargin(current, currency) : 'None'}
          </p>
        </div>
        {canEdit ? (
          <Button
            size="sm"
            variant={editing ? 'secondary' : 'outline'}
            aria-expanded={editing}
            aria-controls={`margin-form-${id}`}
            onClick={onToggle}
          >
            <Pencil aria-hidden />
            Change margin
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          id={`margin-form-${id}`}
          aria-label={`Margin for ${title}`}
          className="mt-4 space-y-4 rounded-lg border border-border/60 bg-background p-4"
          onSubmit={submit}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`margin-model-${id}`}>Margin</Label>
              <AdminNativeSelect
                id={`margin-model-${id}`}
                name="model"
                value={model}
                onChange={(event) =>
                  setModel(event.target.value as 'fixed' | 'percentage' | 'none')
                }
              >
                <option value="fixed">Fixed amount a lesson ({currency})</option>
                <option value="percentage">{"Percentage of the tutor's pay"}</option>
                <option value="none">None: use the subject or academy pricing</option>
              </AdminNativeSelect>
            </div>
            {model === 'none' ? null : (
              <div className="space-y-1.5">
                <Label htmlFor={`margin-amount-${id}`}>
                  {model === 'percentage' ? 'Percentage' : `Amount (${currency})`}
                </Label>
                <Input
                  id={`margin-amount-${id}`}
                  name="amount"
                  inputMode="decimal"
                  placeholder={model === 'percentage' ? '20' : '5.00'}
                  required
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`margin-from-${id}`}>Takes effect on</Label>
              <Input
                id={`margin-from-${id}`}
                name="effectiveFrom"
                type="date"
                required
                min={dayAfter(1)}
                defaultValue={dayAfter(7)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`margin-reason-${id}`}>Reason</Label>
              <Input id={`margin-reason-${id}`} name="reason" required maxLength={500} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onToggle}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              Save margin
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
