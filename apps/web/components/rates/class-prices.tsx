'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { CalendarClock, Hourglass, Pencil } from 'lucide-react';
import type {
  FamilyPriceVersionsVM,
  PublishClassroomPricesPayload,
  TutorClassroomRateVM,
  TutorHourlyPriceVM,
  TutorPaySource,
  TutorRateVersionVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { amountValue, convertMinor } from '@iconicedu/web/components/rates/amounts';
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

/** Where a price in force was set, in staff's words. */
export const PRICE_SOURCE_LABEL: Record<TutorHourlyPriceVM['source'], string> = {
  student_family_price: 'Set for this student',
  classroom_family_price: 'Set for this class',
  classroom_margin: 'Set for this class',
  agreed_family_price: 'Agreed at booking',
  tutor_subject_family_price: "Tutor's price",
  tutor_subject_margin: "Tutor's price",
  subject_family_price: "Subject's price",
  subject: "Subject's price",
  organization_family_price: "Academy's price",
  organization: "Academy's price",
};

export const PAY_SOURCE_LABEL: Record<TutorPaySource, string> = {
  student: 'Set for this student',
  classroom: 'Set for this class',
  tutor: "Tutor's rate",
  subject: 'Subject default',
  organization: 'Academy default',
};

function PriceFigure({
  title,
  price,
  currency,
  empty = 'Not set',
}: {
  title: string;
  price: ClassPrice;
  currency: string;
  empty?: string;
}) {
  const amount = inForce(price);
  return (
    <div className="min-w-0 space-y-1" role="group" aria-label={title}>
      <p className="text-sm text-muted-foreground">{title}</p>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-lg font-semibold leading-tight tabular-nums">
          {amount === null ? empty : formatMinor(amount, currency)}
          {amount === null ? null : (
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              per hour
            </span>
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

/** What families billed in one currency pay in a class, per hour. */
export interface ClassFamilyPrice {
  currency: string;
  price: ClassPrice;
  /** How many families pay it: several in a group class. */
  count?: number;
  /** Today's price for a new booking, offered when it isn't what the family pays. */
  usualMinor?: number | null;
  /** Pay-currency units per unit of this currency, when the tutor is paid in another. */
  exchangeRate?: string | null;
}

/**
 * ADR-042 §2, ADR-043 §6: what the tutor is paid and families pay for an hour in one
 * class (or for one student in it), with one form that saves both. Each family price is
 * in the families' own currency. They are left out for staff who don't see them.
 */
export function ClassPricesRow({
  id,
  title,
  detail,
  badge,
  summary,
  tutorPay,
  familyPrices,
  pendingRate,
  rateCurrency,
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
  /** Under the amounts: the exchange rate and what the academy keeps. */
  summary?: ReactNode;
  tutorPay: ClassPrice;
  /** One for each currency the class's families are billed in. */
  familyPrices?: ClassFamilyPrice[];
  /** A rate the tutor asked for that staff haven't decided. */
  pendingRate?: TutorRateVersionVM | null;
  rateCurrency: string;
  canEdit: boolean;
  busy: boolean;
  editing: boolean;
  onToggle: () => void;
  onError: (message: string) => void;
  onSubmit: (input: ClassPricesInput) => void;
}) {
  const formId = `class-prices-${id}`;
  const families = familyPrices ?? [];
  const several = families.length > 1;
  const startTutor = amountValue(inForce(tutorPay), rateCurrency);
  const startFamily = (family: ClassFamilyPrice) =>
    amountValue(inForce(family.price), family.currency);
  const start = () => ({
    tutor: startTutor,
    family: Object.fromEntries(
      families.map((family) => [family.currency, startFamily(family)]),
    ) as Record<string, string>,
  });
  const [draft, setDraft] = useState(start);
  const typedFamily = (family: ClassFamilyPrice) =>
    draft.family[family.currency] ?? startFamily(family);
  const typeFamily = (currency: string, value: string) =>
    setDraft((current) => ({
      ...current,
      family: { ...current.family, [currency]: value },
    }));

  const toggle = () => {
    setDraft(start());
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
    const tutor = changed(draft.tutor, startTutor, tutorPay, rateCurrency);
    const changes = families.map((family) => ({
      currency: family.currency,
      amountMinor: changed(
        typedFamily(family),
        startFamily(family),
        family.price,
        family.currency,
      ),
    }));
    if (tutor === null || changes.some((change) => change.amountMinor === null)) {
      onError('Enter amounts like 45.00, or leave one empty to use the usual price.');
      return;
    }
    const saved = changes.flatMap(({ currency, amountMinor }) =>
      typeof amountMinor === 'number' ? [{ currency, amountMinor }] : [],
    );
    if (tutor === undefined && !saved.length) {
      onError('Change what the tutor is paid or the family pays first.');
      return;
    }
    onError('');
    onSubmit({
      ...(tutor === undefined
        ? {}
        : { tutorPay: { currency: rateCurrency, amountMinor: tutor } }),
      ...(saved.length ? { familyPrices: saved } : {}),
      effectiveFrom: String(data.get('effectiveFrom') ?? ''),
      reason: String(data.get('reason') ?? '').trim(),
    });
  };

  /** One hour as typed now. Families paying in different currencies don't add up. */
  const split = () => {
    const [family] = families;
    if (!family || several) return null;
    const { currency, count = 1 } = family;
    const typedTutor = draft.tutor.trim()
      ? parseMajorToMinor(draft.tutor, rateCurrency)
      : tutorPay.fallbackMinor;
    const each = typedFamily(family).trim()
      ? parseMajorToMinor(typedFamily(family), currency)
      : family.price.fallbackMinor;
    if (typedTutor === null || each === null) return null;
    const pay = convertMinor(typedTutor, rateCurrency, currency, family.exchangeRate);
    if (pay === null) return null;
    const total = each * count;
    const money = (minor: number) => formatMinor(minor, currency);
    return {
      loses: total < pay,
      text: `For an hour: ${
        count > 1
          ? `${count} families pay ${money(total)}`
          : `the family pays ${money(total)}`
      }, the tutor gets ${rateCurrency === currency ? '' : 'about '}${money(pay)}, the academy ${
        total < pay ? 'loses' : 'keeps'
      } ${money(Math.abs(total - pay))}.`,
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
        <PriceFigure title="Tutor is paid" price={tutorPay} currency={rateCurrency} />
        {families.map((family) => (
          <PriceFigure
            key={family.currency}
            title={several ? `Families in ${family.currency} pay` : 'Family pays'}
            price={family.price}
            currency={family.currency}
            empty={(family.count ?? 1) > 1 ? 'Differs by student' : undefined}
          />
        ))}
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
      {summary ? (
        <div className="mt-2 text-sm text-muted-foreground">{summary}</div>
      ) : null}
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
              label={`Tutor is paid (${rateCurrency}, per hour)`}
            >
              <Input
                id={`${formId}-tutor`}
                inputMode="decimal"
                placeholder={amountValue(tutorPay.fallbackMinor, rateCurrency) || '45.00'}
                value={draft.tutor}
                autoFocus
                onChange={(event) =>
                  setDraft((current) => ({ ...current, tutor: event.target.value }))
                }
              />
            </AdminField>
            {families.map((family) => {
              const inputId = `${formId}-family-${family.currency}`;
              const usual = amountValue(family.usualMinor ?? null, family.currency);
              return (
                <AdminField
                  key={family.currency}
                  id={inputId}
                  label={`Family pays (${family.currency}, per hour)`}
                >
                  <Input
                    id={inputId}
                    inputMode="decimal"
                    placeholder={
                      amountValue(family.price.fallbackMinor, family.currency) || '60.00'
                    }
                    value={typedFamily(family)}
                    onChange={(event) => typeFamily(family.currency, event.target.value)}
                  />
                  {usual && usual !== typedFamily(family).trim() ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto justify-start px-0"
                      onClick={() => typeFamily(family.currency, usual)}
                    >
                      {`Use the usual price now, ${formatMinor(family.usualMinor!, family.currency)}`}
                    </Button>
                  ) : null}
                </AdminField>
              );
            })}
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
            Leave an amount empty to end the price set here. If the family pays more, both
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
