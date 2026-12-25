'use client';

import * as React from 'react';
import { CreditCard, PiggyBank, Receipt } from 'lucide-react';
import {
  AUTOPAY_CONSENT_TEXT,
  autoReloadConsentText,
  nextAutopayCharge,
  type AutoReloadHoldReason,
  type AutoReloadVM,
  type CardFeePolicyVM,
  type CreditLimitsVM,
  type FamilyBillingAccountVM,
  type SetAutoReloadPayload,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  Loader2,
  Switch,
} from '@iconicedu/ui-web';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { CardFeeNote } from './card-fee-note';

const HOLD_LABELS: Record<AutoReloadHoldReason, string> = {
  paused: 'Paused after failed charges. Turn it on again, or save a new card.',
  weekly_cap: 'Weekly maximum reached. It resumes as earlier reloads pass 7 days.',
  outside_limits:
    'Your organization changed its limits. Choose new amounts to turn it on again.',
  no_card: 'Save a card to use auto-reload.',
};

const toMajor = (minor: number) => String(minor / 100);

/** Today where the family is; only for wording, the API decides when to charge. */
const localToday = () => new Date().toLocaleDateString('en-CA');

function formatDay(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Everything charged without the family doing anything, in one place: autopay for
 * bills, auto-reload for lesson credit, and the card both use. Turning either on
 * opens its terms first; turning it off takes effect at once.
 */
export function AutomaticPaymentsCard({
  account,
  busy,
  onSaveCard,
  onRemoveCard,
  onAutopay,
  onAutoReload,
  cardFee = null,
}: {
  account: FamilyBillingAccountVM;
  busy: string | null;
  onSaveCard: () => void;
  onRemoveCard: (methodId: string) => void;
  onAutopay: (enabled: boolean) => void;
  onAutoReload: (input: SetAutoReloadPayload) => void;
  /** ADR-035: the card fee each automatic charge adds. */
  cardFee?: CardFeePolicyVM | null;
}) {
  const card = account.savedCard;
  const isOn = Boolean(card?.autopay || account.autoReload?.enabled);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Automatic payments</CardTitle>
        <CardDescription>
          Never miss a payment or run out of credit. You get a receipt for every charge
          and can turn these off at any time.
        </CardDescription>
        <CardFeeNote policy={cardFee} what="Each automatic charge" />
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <AutopayOption account={account} busy={busy} onAutopay={onAutopay} />
          {account.creditLimits ? (
            <AutoReloadOption
              account={account}
              limits={account.creditLimits}
              busy={busy}
              onSave={onAutoReload}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          {card ? (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <CreditCard
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <div>
                  <p>
                    {(card.brand ?? 'Card').toUpperCase()} ending {card.last4 ?? '····'}
                    {card.expMonth && card.expYear
                      ? ` · expires ${String(card.expMonth).padStart(2, '0')}/${card.expYear}`
                      : ''}
                  </p>
                  {isOn ? (
                    <p className="text-xs text-muted-foreground">
                      Removing this card turns automatic payments off.
                    </p>
                  ) : null}
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() => onRemoveCard(card.id)}
              >
                Remove card
              </Button>
            </>
          ) : (
            <>
              <p className="text-muted-foreground">
                Save a card to turn these on. Nothing is charged when you save it.
              </p>
              <Button disabled={busy !== null} onClick={onSaveCard}>
                {busy === 'card' ? <Loader2 className="size-4 animate-spin" /> : null}
                Save a card
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** One automatic payment: what it is, whether it is on, and its switch. */
function Option({
  id,
  icon: Icon,
  title,
  state,
  disabled,
  onToggle,
  children,
}: {
  id: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  state: 'on' | 'off' | 'paused';
  disabled: boolean;
  onToggle: (on: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <Label htmlFor={id} className="font-medium">
            {title}
          </Label>
          <Badge
            variant={
              state === 'on'
                ? 'default'
                : state === 'paused'
                  ? 'destructive'
                  : 'secondary'
            }
          >
            {state === 'on' ? 'On' : state === 'paused' ? 'Paused' : 'Off'}
          </Badge>
        </div>
        <Switch
          id={id}
          // Off until the terms are accepted, so it never looks on before it is.
          checked={state !== 'off'}
          disabled={disabled}
          onCheckedChange={onToggle}
        />
      </div>
      {children}
    </div>
  );
}

function ConsentCheckbox({
  id,
  text,
  checked,
  onChange,
}: {
  id: string;
  text: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <Label htmlFor={id} className="font-normal leading-snug">
        {text}
      </Label>
    </div>
  );
}

/** Charges the saved card for bills and top-ups on their due date. */
function AutopayOption({
  account,
  busy,
  onAutopay,
}: {
  account: FamilyBillingAccountVM;
  busy: string | null;
  onAutopay: (enabled: boolean) => void;
}) {
  const card = account.savedCard;
  const [open, setOpen] = React.useState(false);
  const [consent, setConsent] = React.useState(false);
  const next = nextAutopayCharge(account.openItems, localToday());
  const paused = Boolean(card?.autopay && card.autopayPaused);
  const isOn = Boolean(card?.autopay);
  const amount = next ? formatMinor(next.amountMinor, account.currency) : '';
  const showTerms = Boolean(card) && (open || paused);

  return (
    <Option
      id={`autopay-${account.currency}`}
      icon={Receipt}
      title="Autopay for bills"
      state={paused ? 'paused' : isOn ? 'on' : 'off'}
      disabled={!card || busy !== null}
      onToggle={(on) => {
        setConsent(false);
        if (!on) onAutopay(false);
        setOpen(on && !open);
      }}
    >
      {paused ? (
        <p className="text-destructive">
          Your card was declined several times. Accept again to retry.
        </p>
      ) : isOn ? (
        <p className="font-medium">
          {!next
            ? 'Nothing to charge right now.'
            : next.dueNow
              ? `Charges ${amount} within a day.`
              : `Charges ${amount} on ${formatDay(next.dueDate)}.`}
        </p>
      ) : null}
      <p className="text-muted-foreground">
        Pays monthly bills and top-ups from your card on their due date.
      </p>
      {showTerms ? (
        <>
          <ConsentCheckbox
            id={`autopay-consent-${account.currency}`}
            text={AUTOPAY_CONSENT_TEXT}
            checked={consent}
            onChange={setConsent}
          />
          <Button
            size="sm"
            className="self-start"
            disabled={!consent || busy !== null}
            onClick={() => {
              onAutopay(true);
              setOpen(false);
              setConsent(false);
            }}
          >
            {busy === 'autopay' ? <Loader2 className="size-4 animate-spin" /> : null}
            {paused ? 'Turn autopay back on' : 'Turn on autopay'}
          </Button>
        </>
      ) : null}
    </Option>
  );
}

/**
 * Adds a set amount from the saved card when credit drops below a threshold, never
 * more than the weekly maximum. Amounts start from the suggestions; the consent
 * shown is the exact text the API checks and stores.
 */
function AutoReloadOption({
  account,
  limits,
  busy,
  onSave,
}: {
  account: FamilyBillingAccountVM;
  limits: CreditLimitsVM;
  busy: string | null;
  onSave: (input: SetAutoReloadPayload) => void;
}) {
  const current = account.autoReload ?? null;
  const isOn = Boolean(current?.enabled);
  const held = Boolean(
    isOn && current?.holdReason && current.holdReason !== 'weekly_cap',
  );
  const [open, setOpen] = React.useState(false);

  return (
    <Option
      id={`auto-reload-${account.currency}`}
      icon={PiggyBank}
      title="Auto-reload for credit"
      state={held ? 'paused' : isOn ? 'on' : 'off'}
      disabled={!account.savedCard || busy !== null}
      onToggle={(on) => {
        if (!on)
          onSave({
            currency: account.currency,
            enabled: false,
            thresholdMinor: current!.thresholdMinor,
            reloadMinor: current!.reloadMinor,
            weeklyCapMinor: current!.weeklyCapMinor,
          });
        setOpen(on && !open);
      }}
    >
      {isOn && current && !open ? (
        <AutoReloadStatus current={current} currency={account.currency} />
      ) : (
        <p className="text-muted-foreground">
          Adds credit from your card when your balance runs low, up to a weekly maximum
          you choose.
        </p>
      )}
      {isOn && !open ? (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={busy !== null}
          onClick={() => setOpen(true)}
        >
          {held ? 'Review and turn back on' : 'Change amounts'}
        </Button>
      ) : null}
      {open && account.savedCard ? (
        <AutoReloadForm
          start={current ?? limits.suggested}
          limits={limits}
          currency={account.currency}
          isOn={isOn && !held}
          busy={busy}
          onCancel={() => setOpen(false)}
          onSave={(input) => {
            onSave(input);
            setOpen(false);
          }}
        />
      ) : null}
    </Option>
  );
}

function AutoReloadStatus({
  current,
  currency,
}: {
  current: AutoReloadVM;
  currency: string;
}) {
  const money = (minor: number) => formatMinor(minor, currency);
  return (
    <>
      <p className="font-medium">
        Adds {money(current.reloadMinor)} when credit drops below{' '}
        {money(current.thresholdMinor)}.
      </p>
      <div className="flex flex-col gap-1">
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
          role="meter"
          aria-label="Auto-reload used this week"
          aria-valuemin={0}
          aria-valuemax={current.weeklyCapMinor}
          aria-valuenow={current.spentThisWeekMinor}
        >
          <div
            className="h-full bg-primary"
            style={{
              width: `${Math.min(100, (current.spentThisWeekMinor / current.weeklyCapMinor) * 100)}%`,
            }}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {money(current.spentThisWeekMinor)} of {money(current.weeklyCapMinor)} used in
          the last 7 days
        </p>
      </div>
      {current.holdReason ? (
        <p
          className={
            current.holdReason === 'weekly_cap'
              ? 'text-muted-foreground'
              : 'text-destructive'
          }
        >
          {HOLD_LABELS[current.holdReason]}
        </p>
      ) : null}
    </>
  );
}

function AutoReloadForm({
  start,
  limits,
  currency,
  isOn,
  busy,
  onCancel,
  onSave,
}: {
  start: CreditLimitsVM['suggested'];
  limits: CreditLimitsVM;
  currency: string;
  isOn: boolean;
  busy: string | null;
  onCancel: () => void;
  onSave: (input: SetAutoReloadPayload) => void;
}) {
  const [threshold, setThreshold] = React.useState(toMajor(start.thresholdMinor));
  const [reload, setReload] = React.useState(toMajor(start.reloadMinor));
  const [cap, setCap] = React.useState(toMajor(start.weeklyCapMinor));
  const [consent, setConsent] = React.useState(false);
  const money = (minor: number) => formatMinor(minor, currency);
  const thresholdMinor = parseMajorToMinor(threshold, currency);
  const reloadMinor = parseMajorToMinor(reload, currency);
  const weeklyCapMinor = parseMajorToMinor(cap, currency);
  const amounts =
    thresholdMinor !== null && reloadMinor !== null && weeklyCapMinor !== null
      ? { thresholdMinor, reloadMinor, weeklyCapMinor }
      : null;
  const consentText = amounts ? autoReloadConsentText({ currency, ...amounts }) : null;

  const field = (
    name: string,
    label: string,
    value: string,
    set: (value: string) => void,
  ) => (
    <div className="flex flex-col justify-end gap-1">
      <Label htmlFor={`auto-reload-${name}-${currency}`}>{label}</Label>
      <Input
        id={`auto-reload-${name}-${currency}`}
        inputMode="decimal"
        value={value}
        onChange={(event) => {
          set(event.target.value);
          // Consent names the amounts, so new amounts need it again.
          setConsent(false);
        }}
      />
    </div>
  );

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        {field('threshold', 'When credit drops below', threshold, setThreshold)}
        {field('reload', 'Add', reload, setReload)}
        {field('cap', 'Weekly maximum', cap, setCap)}
      </div>
      <p className="text-xs text-muted-foreground">
        Add between {money(limits.topUpMinMinor)} and {money(limits.topUpMaxMinor)};
        weekly maximum up to {money(limits.weeklyCapMaxMinor)}.{' '}
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-xs"
          onClick={() => {
            setThreshold(toMajor(limits.suggested.thresholdMinor));
            setReload(toMajor(limits.suggested.reloadMinor));
            setCap(toMajor(limits.suggested.weeklyCapMinor));
            setConsent(false);
          }}
        >
          Use suggested amounts
        </Button>
      </p>
      {consentText ? (
        <ConsentCheckbox
          id={`auto-reload-consent-${currency}`}
          text={consentText}
          checked={consent}
          onChange={setConsent}
        />
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!consent || !amounts || busy !== null}
          onClick={() =>
            onSave({ currency, enabled: true, ...amounts!, consentText: consentText! })
          }
        >
          {busy === 'auto-reload' ? <Loader2 className="size-4 animate-spin" /> : null}
          {isOn ? 'Save amounts' : 'Turn on auto-reload'}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </>
  );
}
