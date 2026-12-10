'use client';

import * as React from 'react';
import {
  autoReloadConsentText,
  type AutoReloadHoldReason,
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

const HOLD_LABELS: Record<AutoReloadHoldReason, string> = {
  paused: 'Paused after failed charges. Save a new card or turn it on again.',
  weekly_cap: 'Weekly maximum reached. It resumes as earlier reloads pass 7 days.',
  outside_limits:
    'Your organization changed its limits. Choose new amounts to turn it on again.',
  no_card: 'Save a card to use auto-reload.',
};

const toMajor = (minor: number) => String(minor / 100);

/**
 * Add credit any time, like topping up a prepaid balance: quick amounts
 * suggested from the family's weekly lessons, or any amount within the
 * organization's limits, paid through Stripe Checkout.
 */
export function AddCreditCard({
  account,
  busy,
  onAddCredit,
}: {
  account: FamilyBillingAccountVM;
  busy: string | null;
  onAddCredit: (amountMinor: number) => void;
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

/**
 * Auto-reload: add a set amount from the saved card when credit drops below a
 * threshold, never more than the weekly maximum. Amounts start from the
 * suggestions; the consent shown is the exact text the API checks and stores.
 */
export function AutoReloadCard({
  account,
  busy,
  onSaveCard,
  onSave,
}: {
  account: FamilyBillingAccountVM;
  busy: string | null;
  onSaveCard: () => void;
  onSave: (input: SetAutoReloadPayload) => void;
}) {
  const limits = account.creditLimits;
  const current = account.autoReload ?? null;
  const [editing, setEditing] = React.useState(false);
  const start = current ?? limits?.suggested;
  const [threshold, setThreshold] = React.useState(
    start ? toMajor(start.thresholdMinor) : '',
  );
  const [reload, setReload] = React.useState(start ? toMajor(start.reloadMinor) : '');
  const [cap, setCap] = React.useState(start ? toMajor(start.weeklyCapMinor) : '');
  const [consent, setConsent] = React.useState(false);
  if (!limits) return null;
  const money = (minor: number) => formatMinor(minor, account.currency);
  const amounts = {
    thresholdMinor: parseMajorToMinor(threshold, account.currency),
    reloadMinor: parseMajorToMinor(reload, account.currency),
    weeklyCapMinor: parseMajorToMinor(cap, account.currency),
  };
  const complete =
    amounts.thresholdMinor !== null &&
    amounts.reloadMinor !== null &&
    amounts.weeklyCapMinor !== null;
  const consentText = complete
    ? autoReloadConsentText({
        currency: account.currency,
        thresholdMinor: amounts.thresholdMinor!,
        reloadMinor: amounts.reloadMinor!,
        weeklyCapMinor: amounts.weeklyCapMinor!,
      })
    : null;
  const isOn = Boolean(current?.enabled);
  const id = (name: string) => `auto-reload-${name}-${account.currency}`;

  const useSuggested = () => {
    setThreshold(toMajor(limits.suggested.thresholdMinor));
    setReload(toMajor(limits.suggested.reloadMinor));
    setCap(toMajor(limits.suggested.weeklyCapMinor));
    setConsent(false);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Auto-reload</CardTitle>
        <CardDescription>
          Keep credit topped up from your saved card, with a weekly maximum you choose.
          You get a receipt for every charge.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {!account.savedCard ? (
          <Button
            variant="outline"
            className="self-start"
            disabled={busy !== null}
            onClick={onSaveCard}
          >
            Save a card to use auto-reload
          </Button>
        ) : isOn && current && !editing ? (
          <>
            <div className="flex items-center gap-2">
              <Switch
                id={id('on')}
                checked
                disabled={busy !== null}
                onCheckedChange={(checked) =>
                  !checked &&
                  onSave({
                    currency: account.currency,
                    enabled: false,
                    thresholdMinor: current.thresholdMinor,
                    reloadMinor: current.reloadMinor,
                    weeklyCapMinor: current.weeklyCapMinor,
                  })
                }
              />
              <Label htmlFor={id('on')}>Auto-reload is on</Label>
            </div>
            <p>
              Adds {money(current.reloadMinor)} when credit drops below{' '}
              {money(current.thresholdMinor)}.
            </p>
            <div className="flex flex-col gap-1">
              <div
                className="h-2 w-full max-w-xs overflow-hidden rounded-full bg-muted"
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
                {money(current.spentThisWeekMinor)} of {money(current.weeklyCapMinor)}{' '}
                used in the last 7 days
              </p>
            </div>
            {current.holdReason ? (
              <Badge
                variant={
                  current.holdReason === 'weekly_cap' ? 'secondary' : 'destructive'
                }
                className="self-start whitespace-normal"
              >
                {HOLD_LABELS[current.holdReason]}
              </Badge>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              disabled={busy !== null}
              onClick={() => {
                setConsent(false);
                setEditing(true);
              }}
            >
              Change amounts
            </Button>
          </>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor={id('threshold')}>When credit drops below</Label>
                <Input
                  id={id('threshold')}
                  inputMode="decimal"
                  value={threshold}
                  onChange={(event) => {
                    setThreshold(event.target.value);
                    setConsent(false);
                  }}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={id('reload')}>Add</Label>
                <Input
                  id={id('reload')}
                  inputMode="decimal"
                  value={reload}
                  onChange={(event) => {
                    setReload(event.target.value);
                    setConsent(false);
                  }}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={id('cap')}>Weekly maximum</Label>
                <Input
                  id={id('cap')}
                  inputMode="decimal"
                  value={cap}
                  onChange={(event) => {
                    setCap(event.target.value);
                    setConsent(false);
                  }}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Add between {money(limits.topUpMinMinor)} and {money(limits.topUpMaxMinor)};
              weekly maximum up to {money(limits.weeklyCapMaxMinor)}.{' '}
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 text-xs"
                onClick={useSuggested}
              >
                Use suggested amounts
              </Button>
            </p>
            {consentText ? (
              <div className="flex items-start gap-2">
                <Checkbox
                  id={id('consent')}
                  checked={consent}
                  onCheckedChange={(checked) => setConsent(checked === true)}
                />
                <Label htmlFor={id('consent')} className="font-normal leading-snug">
                  {consentText}
                </Label>
              </div>
            ) : null}
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={!consent || !consentText || busy !== null}
                onClick={() => {
                  onSave({
                    currency: account.currency,
                    enabled: true,
                    thresholdMinor: amounts.thresholdMinor!,
                    reloadMinor: amounts.reloadMinor!,
                    weeklyCapMinor: amounts.weeklyCapMinor!,
                    consentText: consentText!,
                  });
                  setEditing(false);
                }}
              >
                {busy === 'auto-reload' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : null}
                {isOn ? 'Save amounts' : 'Turn on auto-reload'}
              </Button>
              {editing ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </Button>
              ) : null}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
