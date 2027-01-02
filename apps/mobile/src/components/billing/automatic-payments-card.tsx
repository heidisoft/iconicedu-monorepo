import React, { useState } from 'react';
import { Alert, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { CreditCard, PiggyBank, Receipt, type LucideIcon } from 'lucide-react-native';
import {
  AUTOPAY_CONSENT_TEXT,
  autoReloadConsentText,
  formatCalendarDate,
  nextAutopayCharge,
  type AutoReloadHoldReason,
  type AutoReloadVM,
  type CreditLimitsVM,
  type FamilyBillingAccountVM,
  type SetAutoReloadPayload,
} from '@iconicedu/shared-types';
import { formatMinor, parseMajorToMinor } from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { localToday } from './billing-status-card';
import { TickBox } from './tick-box';

const HOLD_LABELS: Record<AutoReloadHoldReason, string> = {
  paused: 'Paused after failed charges. Turn it on again, or save a new card.',
  weekly_cap: 'Weekly maximum reached. It resumes as earlier reloads pass 7 days.',
  outside_limits:
    'Your organization changed its limits. Choose new amounts to turn it on again.',
  no_card: 'Save a card to use auto-reload.',
};

const toMajor = (minor: number) => String(minor / 100);

/**
 * Everything charged without the family doing anything, in one place as on the web:
 * the saved card, autopay for bills and auto-reload for credit. Turning either on
 * opens its terms first, after saving a card when there is none; turning it off takes
 * effect at once.
 */
export function AutomaticPaymentsCard({
  account,
  busy,
  onSaveCard,
  onRemoveCard,
  onAutopay,
  onAutoReload,
  s,
}: {
  account: FamilyBillingAccountVM;
  busy: boolean;
  onSaveCard: () => void;
  onRemoveCard: (methodId: string) => void;
  onAutopay: (enabled: boolean) => void;
  onAutoReload: (input: SetAutoReloadPayload) => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const card = account.savedCard;
  const isOn = Boolean(card?.autopay || account.autoReload?.enabled);
  // What they were turning on when a card was needed first; its terms open once it is saved.
  const [wanted, setWanted] = useState<'autopay' | 'auto-reload' | null>(null);
  const cardKey = card?.id ?? 'none';
  const saveCardFor = (option: typeof wanted) => {
    setWanted(option);
    onSaveCard();
  };
  const small = (label: string, onPress: () => void) => (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={[s.small, { alignSelf: 'flex-start' }, busy && s.disabled]}
    >
      <Text style={s.smallText}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={s.card}>
      <Text accessibilityRole="header" style={s.title}>
        How you pay
      </Text>
      {card ? (
        <View style={s.inset}>
          <View style={s.inline}>
            <CreditCard size={20} color={colors.textMuted} />
            <Text style={[s.body, s.grow]}>
              {(card.brand ?? 'Card').toUpperCase()} ending {card.last4 ?? '····'}
              {card.expMonth && card.expYear
                ? ` · expires ${String(card.expMonth).padStart(2, '0')}/${card.expYear}`
                : ''}
            </Text>
          </View>
          <View style={s.chips}>
            {/* A new card starts without autopay, so its terms are asked for again. */}
            {small('Change card', () => saveCardFor(card.autopay ? 'autopay' : null))}
            {small('Remove card', () =>
              Alert.alert(
                'Remove this card?',
                isOn
                  ? 'Automatic payments will be turned off.'
                  : 'You can save a card again at any time.',
                [
                  { text: 'Keep card', style: 'cancel' },
                  {
                    text: 'Remove',
                    style: 'destructive',
                    onPress: () => onRemoveCard(card.id),
                  },
                ],
              ),
            )}
          </View>
        </View>
      ) : (
        <View style={s.inset}>
          <Text style={s.muted}>
            No card saved. Nothing is charged when you save one.
          </Text>
          {small('Save a card', () => saveCardFor(null))}
        </View>
      )}
      {/* Starting over with each card, so terms open for the one just saved. */}
      <AutopayOption
        key={`autopay:${cardKey}`}
        account={account}
        busy={busy}
        startOpen={Boolean(card) && wanted === 'autopay' && !card?.autopay}
        onNeedCard={() => saveCardFor('autopay')}
        onAutopay={onAutopay}
        s={s}
      />
      {account.creditLimits ? (
        <>
          <View style={s.divider} />
          <AutoReloadOption
            key={`auto-reload:${cardKey}`}
            account={account}
            limits={account.creditLimits}
            busy={busy}
            startOpen={
              Boolean(card) && wanted === 'auto-reload' && !account.autoReload?.enabled
            }
            onNeedCard={() => saveCardFor('auto-reload')}
            onSave={onAutoReload}
            s={s}
          />
        </>
      ) : null}
    </View>
  );
}

/** One automatic payment: what it is, whether it is on, and its switch. */
function Option({
  icon: Icon,
  title,
  state,
  disabled,
  onToggle,
  children,
  s,
}: {
  icon: LucideIcon;
  title: string;
  state: 'on' | 'off' | 'paused';
  disabled: boolean;
  onToggle: (on: boolean) => void;
  children: React.ReactNode;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <View style={s.inline}>
        <Icon size={19} color={colors.textMuted} />
        <Text style={[s.title, s.grow]}>{title}</Text>
        {/* The switch says on or off; only a stop needs words. */}
        {state === 'paused' ? <Text style={s.error}>Paused</Text> : null}
        <Switch
          accessibilityLabel={title}
          // Off until the terms are accepted, so it never looks on before it is.
          value={state !== 'off'}
          disabled={disabled}
          onValueChange={onToggle}
          trackColor={{ false: colors.switchTrackOff, true: colors.primary }}
        />
      </View>
      {children}
    </View>
  );
}

/** Charges the saved card for bills and top-ups on their due date. */
function AutopayOption({
  account,
  busy,
  startOpen,
  onNeedCard,
  onAutopay,
  s,
}: {
  account: FamilyBillingAccountVM;
  busy: boolean;
  startOpen: boolean;
  onNeedCard: () => void;
  onAutopay: (enabled: boolean) => void;
  s: BookingStyles;
}) {
  const card = account.savedCard;
  const [open, setOpen] = useState(startOpen);
  const [consent, setConsent] = useState(false);
  const next = nextAutopayCharge(account.openItems, localToday());
  const isOn = Boolean(card?.autopay);
  const paused = isOn && Boolean(card?.autopayPaused);
  const amount = next ? formatMinor(next.amountMinor, account.currency) : '';

  return (
    <Option
      icon={Receipt}
      title="Autopay for bills"
      state={paused ? 'paused' : isOn ? 'on' : 'off'}
      disabled={busy}
      onToggle={(on) => {
        if (!card) return onNeedCard();
        setConsent(false);
        if (!on) onAutopay(false);
        setOpen(on && !open);
      }}
      s={s}
    >
      {paused ? (
        <Text style={s.error}>
          Your card was declined several times. Accept again to retry.
        </Text>
      ) : isOn ? (
        <Text style={s.body}>
          {!next
            ? 'Nothing to charge right now.'
            : next.dueNow
              ? `Charges ${amount} within a day.`
              : `Charges ${amount} on ${formatCalendarDate(next.dueDate)}.`}
        </Text>
      ) : null}
      <Text style={s.muted}>
        Pays monthly bills and top-ups from your card on their due date.
      </Text>
      {card && (paused || (open && !isOn)) ? (
        <>
          <TickBox
            checked={consent}
            label={AUTOPAY_CONSENT_TEXT}
            disabled={busy}
            onPress={() => setConsent((value) => !value)}
          />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: busy || !consent }}
            disabled={busy || !consent}
            onPress={() => {
              onAutopay(true);
              setOpen(false);
              setConsent(false);
            }}
            style={[s.button, (busy || !consent) && s.disabled]}
          >
            <Text style={s.buttonText}>
              {paused ? 'Turn autopay back on' : 'Turn on autopay'}
            </Text>
          </TouchableOpacity>
        </>
      ) : null}
    </Option>
  );
}

/**
 * Adds a set amount from the saved card when credit drops below a threshold, never
 * more than the weekly maximum.
 */
function AutoReloadOption({
  account,
  limits,
  busy,
  startOpen,
  onNeedCard,
  onSave,
  s,
}: {
  account: FamilyBillingAccountVM;
  limits: CreditLimitsVM;
  busy: boolean;
  startOpen: boolean;
  onNeedCard: () => void;
  onSave: (input: SetAutoReloadPayload) => void;
  s: BookingStyles;
}) {
  const current = account.autoReload ?? null;
  const isOn = Boolean(current?.enabled);
  const held = Boolean(
    isOn && current?.holdReason && current.holdReason !== 'weekly_cap',
  );
  const [open, setOpen] = useState(startOpen);

  return (
    <Option
      icon={PiggyBank}
      title="Auto-reload for credit"
      state={held ? 'paused' : isOn ? 'on' : 'off'}
      disabled={busy}
      onToggle={(on) => {
        // Turning it off never needs a card.
        if (on && !account.savedCard) return onNeedCard();
        if (!on && current)
          onSave({
            currency: account.currency,
            enabled: false,
            thresholdMinor: current.thresholdMinor,
            reloadMinor: current.reloadMinor,
            weeklyCapMinor: current.weeklyCapMinor,
          });
        setOpen(on && !open);
      }}
      s={s}
    >
      {isOn && current && !open ? (
        <AutoReloadStatus current={current} currency={account.currency} s={s} />
      ) : (
        <Text style={s.muted}>
          Adds credit from your card when your balance runs low, up to a weekly maximum
          you choose.
        </Text>
      )}
      {isOn && !open ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => (account.savedCard ? setOpen(true) : onNeedCard())}
          style={[s.small, { alignSelf: 'flex-start' }, busy && s.disabled]}
        >
          <Text style={s.smallText}>
            {held ? 'Review and turn back on' : 'Change amounts'}
          </Text>
        </TouchableOpacity>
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
          s={s}
        />
      ) : null}
    </Option>
  );
}

function AutoReloadStatus({
  current,
  currency,
  s,
}: {
  current: AutoReloadVM;
  currency: string;
  s: BookingStyles;
}) {
  const money = (minor: number) => formatMinor(minor, currency);
  const used = `${money(current.spentThisWeekMinor)} of ${money(current.weeklyCapMinor)} used in the last 7 days`;
  return (
    <>
      <Text style={s.body}>
        Adds {money(current.reloadMinor)} when credit drops below{' '}
        {money(current.thresholdMinor)}.
      </Text>
      {current.startsAt ? (
        <Text style={s.muted}>
          The first reload is on or after{' '}
          {formatCalendarDate(current.startsAt.slice(0, 10))}.
        </Text>
      ) : null}
      <View style={s.meterTrack} accessibilityLabel={used}>
        <View
          style={[
            s.meterFill,
            {
              width: `${Math.min(100, (current.spentThisWeekMinor / current.weeklyCapMinor) * 100)}%`,
            },
          ]}
        />
      </View>
      <Text style={s.muted}>{used}</Text>
      {current.holdReason ? (
        <Text style={current.holdReason === 'weekly_cap' ? s.muted : s.error}>
          {HOLD_LABELS[current.holdReason]}
        </Text>
      ) : null}
    </>
  );
}

/** Amounts start from the suggestions; the consent is the exact text the API stores. */
function AutoReloadForm({
  start,
  limits,
  currency,
  isOn,
  busy,
  onCancel,
  onSave,
  s,
}: {
  start: CreditLimitsVM['suggested'];
  limits: CreditLimitsVM;
  currency: string;
  isOn: boolean;
  busy: boolean;
  onCancel: () => void;
  onSave: (input: SetAutoReloadPayload) => void;
  s: BookingStyles;
}) {
  const [threshold, setThreshold] = useState(toMajor(start.thresholdMinor));
  const [reload, setReload] = useState(toMajor(start.reloadMinor));
  const [cap, setCap] = useState(toMajor(start.weeklyCapMinor));
  const [consent, setConsent] = useState(false);
  const money = (minor: number) => formatMinor(minor, currency);
  const thresholdMinor = parseMajorToMinor(threshold, currency);
  const reloadMinor = parseMajorToMinor(reload, currency);
  const weeklyCapMinor = parseMajorToMinor(cap, currency);
  const amounts =
    thresholdMinor !== null && reloadMinor !== null && weeklyCapMinor !== null
      ? { thresholdMinor, reloadMinor, weeklyCapMinor }
      : null;
  const consentText = amounts ? autoReloadConsentText({ currency, ...amounts }) : null;
  const blocked = busy || !consent || !amounts;

  const field = (label: string, value: string, set: (value: string) => void) => (
    <View style={{ gap: 6 }}>
      <Text style={s.muted}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        keyboardType="decimal-pad"
        value={value}
        onChangeText={(next) => {
          set(next);
          // Consent names the amounts, so new amounts need it again.
          setConsent(false);
        }}
        style={s.input}
      />
    </View>
  );

  return (
    <>
      {field('When credit drops below', threshold, setThreshold)}
      {field('Add', reload, setReload)}
      {field('Weekly maximum', cap, setCap)}
      <Text style={s.muted}>
        Add between {money(limits.topUpMinMinor)} and {money(limits.topUpMaxMinor)};
        weekly maximum up to {money(limits.weeklyCapMaxMinor)}.
      </Text>
      {consentText ? (
        <TickBox
          checked={consent}
          label={consentText}
          disabled={busy}
          onPress={() => setConsent((value) => !value)}
        />
      ) : null}
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        onPress={() =>
          onSave({ currency, enabled: true, ...amounts!, consentText: consentText! })
        }
        style={[s.button, blocked && s.disabled]}
      >
        <Text style={s.buttonText}>{isOn ? 'Save amounts' : 'Turn on auto-reload'}</Text>
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityRole="button"
        disabled={busy}
        onPress={onCancel}
        style={s.secondaryButton}
      >
        <Text style={s.secondaryButtonText}>Cancel</Text>
      </TouchableOpacity>
    </>
  );
}
