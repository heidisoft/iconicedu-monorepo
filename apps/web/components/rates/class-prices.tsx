'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { CalendarClock, Hourglass, Pencil } from 'lucide-react';
import type {
  FamilyPriceVersionsVM,
  PublishClassroomPricesPayload,
  TutorClassroomRateVM,
  TutorRateVersionVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { currencyMinorDigits, minorToMajor } from '@iconicedu/utils';
import { AdminField } from '@iconicedu/web/components/admin/admin-form';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** An amount of 0 has ended, so the next level's price applies again. */
export function livePrice(price: TutorRateVersionVM | null | undefined) {
  return price && price.amountMinor > 0 ? price : null;
}

/** One price as the row shows it: what applies now, where it is from and what comes next. */
export interface ClassPrice {
  /** The class's or student's own price in force. */
  own: TutorRateVersionVM | null;
  ownLabel: string;
  /** What applies without one, in the same unit. */
  fallbackMinor: number | null;
  fallbackLabel: string;
  upcoming: TutorRateVersionVM | null;
}

/** The class's own tutor pay: the newer of the rate staff saved and the tutor's own (ADR-018). */
export function classTutorPay(
  rates: TutorClassroomRateVM,
  fallback: TutorRateVersionVM | null,
  fallbackLabel = 'Subject rate',
): ClassPrice {
  const staff = livePrice(rates.academyRate);
  const tutor = livePrice(rates.currentRate);
  const tutorIsNewer =
    tutor !== null && (!staff || tutor.effectiveFrom > staff.effectiveFrom);
  const next = [rates.academyUpcomingRate, rates.upcomingRate]
    .filter((rate) => rate != null)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  return {
    own: tutorIsNewer ? tutor : staff,
    ownLabel: tutorIsNewer ? "Tutor's classroom rate" : 'Set for this class',
    fallbackMinor: fallback?.amountMinor ?? null,
    fallbackLabel,
    upcoming: next[0] ?? null,
  };
}

export function ownPrice(
  versions: FamilyPriceVersionsVM | undefined,
  ownLabel: string,
  fallback: { minor: number | null; label: string },
): ClassPrice {
  return {
    own: livePrice(versions?.current),
    ownLabel,
    fallbackMinor: fallback.minor,
    fallbackLabel: fallback.label,
    upcoming: versions?.upcoming ?? null,
  };
}

const inForce = (price: ClassPrice) => price.own?.amountMinor ?? price.fallbackMinor;

/** A plain amount for an input, e.g. 4500 USD → "45.00". */
const amountValue = (minor: number | null, currency: string) =>
  minor === null || !currency
    ? ''
    : minorToMajor(minor, currency).toFixed(currencyMinorDigits(currency));

function PriceFigure({
  title,
  price,
  currency,
  unit,
}: {
  title: string;
  price: ClassPrice;
  currency: string;
  unit: string;
}) {
  const amount = inForce(price);
  return (
    <div className="min-w-0 space-y-1" role="group" aria-label={title}>
      <p className="text-sm text-muted-foreground">{title}</p>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-lg font-semibold leading-tight tabular-nums">
          {amount === null ? 'Not set' : formatMinor(amount, currency)}
          {amount === null ? null : (
            <span className="ml-1 text-xs font-normal text-muted-foreground">{unit}</span>
          )}
        </p>
        {amount === null ? null : (
          <Badge
            variant={price.own ? 'secondary' : 'outline'}
            className="font-normal text-muted-foreground"
          >
            {price.own ? price.ownLabel : price.fallbackLabel}
          </Badge>
        )}
      </div>
      {price.upcoming ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClock className="size-3.5" aria-hidden />
          {price.upcoming.amountMinor > 0
            ? `Changes to ${formatMinor(price.upcoming.amountMinor, currency)} from ${price.upcoming.effectiveFrom}`
            : `Ends from ${price.upcoming.effectiveFrom}`}
        </p>
      ) : null}
    </div>
  );
}

export type ClassPricesInput = Omit<PublishClassroomPricesPayload, 'learnerProfileId'>;

/**
 * ADR-042 §2: what the tutor is paid and the family pays in one class (or for one
 * student in it), with one form that saves both. `familyPrice` is left out for staff
 * who don't see family prices.
 */
export function ClassPricesRow({
  id,
  title,
  detail,
  badge,
  tutorPay,
  familyPrice,
  pendingRate,
  rateCurrency,
  billingCurrency,
  baseMinutes,
  familyCount = 1,
  exchangeRate,
  canEdit,
  busy,
  editing,
  onToggle,
  onError,
  onSubmit,
}: {
  id: string;
  title: string;
  detail?: ReactNode;
  badge?: ReactNode;
  tutorPay: ClassPrice;
  familyPrice?: ClassPrice;
  /** A rate the tutor asked for that staff haven't decided. */
  pendingRate?: TutorRateVersionVM | null;
  rateCurrency: string;
  billingCurrency: string;
  /** The lesson length the tutor's rate is for; null when it isn't known here. */
  baseMinutes: number | null;
  /** How many families pay the family price: several in a group class. */
  familyCount?: number;
  /** Pay-currency units per billing-currency unit, when the tutor is paid in another. */
  exchangeRate?: string;
  canEdit: boolean;
  busy: boolean;
  editing: boolean;
  onToggle: () => void;
  onError: (message: string) => void;
  onSubmit: (input: ClassPricesInput) => void;
}) {
  const formId = `class-prices-${id}`;
  const lesson = baseMinutes ? `per ${baseMinutes}-minute lesson` : 'per lesson';
  const start = {
    tutor: amountValue(inForce(tutorPay), rateCurrency),
    family: amountValue(familyPrice ? inForce(familyPrice) : null, billingCurrency),
  };
  const [draft, setDraft] = useState(start);

  const toggle = () => {
    setDraft(start);
    onToggle();
  };

  /** What changed: undefined keeps it, 0 goes back to the usual price, null is not an amount. */
  const changed = (typed: string, initial: string, price: ClassPrice, code: string) => {
    if (typed.trim() === initial) return undefined;
    if (!typed.trim()) return price.own ? 0 : undefined;
    return parseMajorToMinor(typed, code);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const tutor = changed(draft.tutor, start.tutor, tutorPay, rateCurrency);
    const family = familyPrice
      ? changed(draft.family, start.family, familyPrice, billingCurrency)
      : undefined;
    if (tutor === null || family === null) {
      onError('Enter amounts like 45.00, or leave one empty to use the usual price.');
      return;
    }
    if (tutor === undefined && family === undefined) {
      onError('Change what the tutor is paid or the family pays first.');
      return;
    }
    onError('');
    onSubmit({
      ...(tutor === undefined
        ? {}
        : { tutorPay: { currency: rateCurrency, amountMinor: tutor } }),
      ...(family === undefined
        ? {}
        : { familyPrice: { currency: billingCurrency, amountMinor: family } }),
      effectiveFrom: String(data.get('effectiveFrom') ?? ''),
      reason: String(data.get('reason') ?? '').trim(),
    });
  };

  /** One hour as typed now: what families pay, the tutor gets and the academy keeps. */
  const split = () => {
    if (!familyPrice || !baseMinutes) return null;
    const typedTutor = draft.tutor.trim()
      ? parseMajorToMinor(draft.tutor, rateCurrency)
      : tutorPay.fallbackMinor;
    const typedFamily = draft.family.trim()
      ? parseMajorToMinor(draft.family, billingCurrency)
      : familyPrice.fallbackMinor;
    const rate = rateCurrency === billingCurrency ? 1 : Number(exchangeRate);
    if (typedTutor === null || typedFamily === null || !(rate > 0)) return null;
    const toBilling =
      10 ** (currencyMinorDigits(billingCurrency) - currencyMinorDigits(rateCurrency));
    const tutorHour = Math.round((((typedTutor * 60) / baseMinutes) * toBilling) / rate);
    const families = typedFamily * familyCount;
    const money = (minor: number) => formatMinor(minor, billingCurrency);
    return {
      loses: families < tutorHour,
      text: `For an hour: ${
        familyCount > 1
          ? `${familyCount} families pay ${money(families)}`
          : `the family pays ${money(families)}`
      }, the tutor gets ${rate === 1 ? '' : 'about '}${money(tutorHour)}, the academy ${
        families < tutorHour ? 'loses' : 'keeps'
      } ${money(Math.abs(families - tutorHour))}.`,
    };
  };
  const hour = editing ? split() : null;

  return (
    <li className={cn('px-4 py-4 transition-colors sm:px-5', editing && 'bg-muted/30')}>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-56 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{title}</p>
            {badge}
          </div>
          {detail ? <div className="text-sm text-muted-foreground">{detail}</div> : null}
          {pendingRate ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Hourglass className="size-3.5" aria-hidden />
              The tutor asked for {formatMinor(
                pendingRate.amountMinor,
                rateCurrency,
              )}{' '}
              from {pendingRate.effectiveFrom}
            </p>
          ) : null}
        </div>
        <PriceFigure
          title="Tutor is paid"
          price={tutorPay}
          currency={rateCurrency}
          unit={lesson}
        />
        {familyPrice ? (
          <PriceFigure
            title="Family pays"
            price={familyPrice}
            currency={billingCurrency}
            unit="per hour"
          />
        ) : null}
        {canEdit ? (
          <Button
            size="sm"
            variant={editing ? 'secondary' : 'outline'}
            aria-expanded={editing}
            aria-controls={formId}
            onClick={toggle}
          >
            <Pencil aria-hidden />
            Change prices
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          id={formId}
          aria-label={`Prices for ${title}`}
          className="mt-4 space-y-4 rounded-lg border border-border/60 bg-background p-4"
          onSubmit={submit}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <AdminField
              id={`${formId}-tutor`}
              label={`Tutor is paid (${rateCurrency}, ${lesson})`}
            >
              <Input
                id={`${formId}-tutor`}
                inputMode="decimal"
                placeholder={amountValue(tutorPay.fallbackMinor, rateCurrency) || '45.00'}
                value={draft.tutor}
                autoFocus
                onChange={(event) => setDraft({ ...draft, tutor: event.target.value })}
              />
            </AdminField>
            {familyPrice ? (
              <AdminField
                id={`${formId}-family`}
                label={`Family pays (${billingCurrency}, per hour)`}
              >
                <Input
                  id={`${formId}-family`}
                  inputMode="decimal"
                  placeholder={
                    amountValue(familyPrice.fallbackMinor, billingCurrency) || '60.00'
                  }
                  value={draft.family}
                  onChange={(event) => setDraft({ ...draft, family: event.target.value })}
                />
              </AdminField>
            ) : null}
            <AdminField id={`${formId}-from`} label="Starts" required>
              <Input
                id={`${formId}-from`}
                name="effectiveFrom"
                type="date"
                required
                min={today()}
                defaultValue={today()}
              />
            </AdminField>
            <AdminField id={`${formId}-reason`} label="Reason" required>
              <Input
                id={`${formId}-reason`}
                name="reason"
                required
                maxLength={500}
                placeholder="Agreed with the tutor and family"
              />
            </AdminField>
          </div>
          {hour ? (
            <p
              className={cn(
                'text-sm',
                hour.loses ? 'text-warning' : 'text-muted-foreground',
              )}
              aria-live="polite"
            >
              {hour.text}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            Leave an amount empty to use the usual price. If the family pays more, both
            changes wait for the family’s notice.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={toggle}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Save prices
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
