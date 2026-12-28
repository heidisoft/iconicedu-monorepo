'use client';

import type { FormEvent, HTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { CalendarClock, CircleX, Hourglass, Info, Pencil } from 'lucide-react';
import type { TutorDeclinedRateVM, TutorRateVersionVM } from '@iconicedu/shared-types';
import { Badge, Button, Input, Label } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

const DAY_MS = 24 * 60 * 60 * 1000;

function shiftDate(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export interface RateVersions {
  currentRate: TutorRateVersionVM | null;
  upcomingRate: TutorRateVersionVM | null;
  pendingRate: TutorRateVersionVM | null;
  declinedRate?: TutorDeclinedRateVM | null;
}

/** A short line of context above a rate list, such as the allowed range. */
export function RateNotice({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-border/60 bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A titled group of rates (subjects or classrooms) with its own empty state. */
export function RateSection({
  icon: Icon,
  title,
  description,
  count,
  empty,
  children,
  ...rest
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  count?: number;
  /** Shown instead of the list when there is nothing to list. */
  empty?: { title: string; description: string } | null;
  children?: ReactNode;
} & Pick<HTMLAttributes<HTMLDivElement>, 'aria-label' | 'role'>) {
  return (
    <div className="space-y-3" {...rest}>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Icon className="size-4 text-muted-foreground" aria-hidden />
          <h3 className="text-sm font-semibold">{title}</h3>
          {count !== undefined && count > 0 ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              {count}
            </span>
          ) : null}
        </div>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {empty ? (
        <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-border px-6 py-8 text-center">
          <Icon className="mb-1 size-5 text-muted-foreground/70" aria-hidden />
          <p className="text-sm font-medium">{empty.title}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{empty.description}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/60 bg-card">
          {children}
        </ul>
      )}
    </div>
  );
}

/** One subject or classroom: what the tutor is paid there, and a form to change it. */
export function RateRow({
  id,
  title,
  detail,
  policy,
  rates,
  fallback,
  fallbackLabel,
  currentLabel = 'Custom rate',
  extraFields,
  submitLabel,
  amountLabel,
  money,
  currency,
  canSubmit,
  requireStaffApproval,
  busy,
  editing,
  onToggle,
  onSubmit,
  onDraftChange,
  preview,
  startsToday = false,
}: {
  id: string;
  title: string;
  detail?: string | null;
  /** The academy's rule for changing this rate, shown to the tutor. */
  policy?: string | null;
  rates: RateVersions;
  /** The rate that applies while there is no rate of this kind. */
  fallback: TutorRateVersionVM | null;
  /** Where the fallback comes from, shown as a badge (such as "Academy default"). */
  fallbackLabel: string;
  /** Where `rates.currentRate` comes from, shown as a badge. */
  currentLabel?: string;
  /** More fields for the change form (staff add a reason and agreement). */
  extraFields?: ReactNode;
  submitLabel?: string;
  /** The amount field's label; defaults to "New rate (currency)". */
  amountLabel?: string;
  money: (amount: number) => string;
  currency: string;
  canSubmit: boolean;
  requireStaffApproval: boolean;
  busy: boolean;
  editing: boolean;
  onToggle: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** Called as the amount or date changes, so the caller can preview it. */
  onDraftChange?: (draft: { amount: string; effectiveFrom: string }) => void;
  /** What the change would do, shown above the form's buttons. */
  preview?: ReactNode;
  /** Staff can start a rate today; a tutor's own waits for approval (ADR-042 §1). */
  startsToday?: boolean;
}) {
  const current = rates.currentRate ?? fallback;
  const isOwn = Boolean(rates.currentRate);
  return (
    <li className={cn('px-4 py-4 transition-colors sm:px-5', editing && 'bg-muted/30')}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{title}</p>
            {current ? (
              <Badge
                variant={isOwn ? 'secondary' : 'outline'}
                className="font-normal text-muted-foreground"
              >
                {isOwn ? currentLabel : fallbackLabel}
              </Badge>
            ) : null}
            {rates.pendingRate ? (
              <Badge variant="outline" className="border-warning/40 text-warning">
                Awaiting approval
              </Badge>
            ) : null}
          </div>
          {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
          {policy ? <p className="text-sm text-muted-foreground">{policy}</p> : null}
          {rates.upcomingRate || rates.pendingRate || rates.declinedRate ? (
            <div className="flex flex-col gap-1 pt-1 text-xs text-muted-foreground">
              {rates.upcomingRate ? (
                <span className="inline-flex items-center gap-1.5">
                  <CalendarClock className="size-3.5" aria-hidden />
                  Changes to {money(rates.upcomingRate.amountMinor)} from{' '}
                  {rates.upcomingRate.effectiveFrom}
                </span>
              ) : null}
              {rates.pendingRate ? (
                <span className="inline-flex items-center gap-1.5">
                  <Hourglass className="size-3.5" aria-hidden />
                  {money(rates.pendingRate.amountMinor)} from{' '}
                  {rates.pendingRate.effectiveFrom}, waiting for staff approval
                </span>
              ) : null}
              {rates.declinedRate ? (
                <span className="inline-flex items-start gap-1.5">
                  <CircleX className="mt-px size-3.5 shrink-0" aria-hidden />
                  <span>
                    {money(rates.declinedRate.amountMinor)} from{' '}
                    {rates.declinedRate.effectiveFrom} was declined:{' '}
                    {rates.declinedRate.reason}
                  </span>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="text-right">
          {current ? (
            <>
              <p className="text-lg font-semibold leading-tight tabular-nums">
                {money(current.amountMinor)}
              </p>
              <p className="text-xs text-muted-foreground">per lesson</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No rate set yet</p>
          )}
        </div>
        {canSubmit ? (
          <Button
            size="sm"
            variant={editing ? 'secondary' : 'outline'}
            aria-expanded={editing}
            aria-controls={`rate-form-${id}`}
            onClick={onToggle}
          >
            <Pencil aria-hidden />
            Change rate
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          id={`rate-form-${id}`}
          className="mt-4 space-y-4 rounded-lg border border-border/60 bg-background p-4 animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none"
          onSubmit={onSubmit}
          onChange={(event) => {
            if (!onDraftChange) return;
            const data = new FormData(event.currentTarget);
            onDraftChange({
              amount: String(data.get('amount') ?? ''),
              effectiveFrom: String(data.get('effectiveFrom') ?? ''),
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`rate-${id}`}>
                {amountLabel ?? `New rate (${currency})`}
              </Label>
              <Input
                id={`rate-${id}`}
                name="amount"
                inputMode="decimal"
                placeholder="45.00"
                required
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`rate-from-${id}`}>Takes effect on</Label>
              <Input
                id={`rate-from-${id}`}
                name="effectiveFrom"
                type="date"
                required
                min={startsToday ? today() : shiftDate(today(), 1)}
                defaultValue={startsToday ? today() : shiftDate(today(), 7)}
              />
            </div>
            {extraFields}
          </div>
          {preview}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onToggle}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {submitLabel ?? (requireStaffApproval ? 'Send for approval' : 'Save rate')}
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
