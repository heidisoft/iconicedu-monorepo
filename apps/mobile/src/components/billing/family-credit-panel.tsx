import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  autoReloadConsentText,
  OFFER_COPY,
  type AutoReloadHoldReason,
  type CardFeePolicyVM,
  type FamilyBillingAccountVM,
  type FamilyOffersVM,
  type SetAutoReloadPayload,
} from '@iconicedu/shared-types';
import { CardFeeNote } from '@/components/billing/card-fee-note';
import { formatMinor, parseMajorToMinor } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

type Styles = ReturnType<typeof makeBillingStyles>;

const HOLD_LABELS: Record<AutoReloadHoldReason, string> = {
  paused: 'Paused after failed charges. Save a new card or turn it on again.',
  weekly_cap: 'Weekly maximum reached. It resumes as earlier reloads pass 7 days.',
  outside_limits: 'Your organization changed its limits. Choose new amounts.',
  no_card: 'Save a card on the web to use auto-reload.',
};

const toMajor = (minor: number) => String(minor / 100);

/**
 * Add credit and auto-reload on mobile: the same rules as the web Billing
 * page. Adding credit opens Stripe Checkout in the browser; saving a card
 * stays on the web.
 */
export function FamilyCreditPanel({
  account,
  busy,
  onAddCredit,
  onSaveAutoReload,
  onSaveCardOnWeb,
  bonus,
  cardFee = null,
  s,
}: {
  account: FamilyBillingAccountVM;
  /** ADR-035: the card fee a top-up or reload adds. */
  cardFee?: CardFeePolicyVM | null;
  /** ADR-024: extra credit on a large enough top-up, once a month. */
  bonus?: FamilyOffersVM['topUpBonus'];
  busy: boolean;
  onAddCredit: (amountMinor: number) => void;
  onSaveAutoReload: (input: SetAutoReloadPayload) => void;
  onSaveCardOnWeb: () => void;
  s: Styles;
}) {
  const limits = account.creditLimits;
  const current = account.autoReload ?? null;
  const [selected, setSelected] = useState<number | null>(
    limits?.presetsMinor[1] ?? limits?.presetsMinor[0] ?? null,
  );
  const [editing, setEditing] = useState(false);
  const start = current ?? limits?.suggested;
  const [threshold, setThreshold] = useState(start ? toMajor(start.thresholdMinor) : '');
  const [reload, setReload] = useState(start ? toMajor(start.reloadMinor) : '');
  const [cap, setCap] = useState(start ? toMajor(start.weeklyCapMinor) : '');
  const [consent, setConsent] = useState(false);
  if (!limits) return null;

  const money = (minor: number) => formatMinor(minor, account.currency);
  const amounts = {
    thresholdMinor: parseMajorToMinor(threshold, account.currency),
    reloadMinor: parseMajorToMinor(reload, account.currency),
    weeklyCapMinor: parseMajorToMinor(cap, account.currency),
  };
  const consentText =
    amounts.thresholdMinor !== null &&
    amounts.reloadMinor !== null &&
    amounts.weeklyCapMinor !== null
      ? autoReloadConsentText({
          currency: account.currency,
          thresholdMinor: amounts.thresholdMinor,
          reloadMinor: amounts.reloadMinor,
          weeklyCapMinor: amounts.weeklyCapMinor,
        })
      : null;
  const isOn = Boolean(current?.enabled);
  const field = (label: string, value: string, set: (value: string) => void) => (
    <View style={{ gap: 4 }}>
      <Text style={s.muted}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        keyboardType="decimal-pad"
        value={value}
        onChangeText={(next) => {
          set(next);
          setConsent(false);
        }}
        style={s.input}
      />
    </View>
  );

  return (
    <>
      <View style={s.card}>
        <Text style={s.title}>Add credit</Text>
        <Text style={s.muted}>
          Lessons are paid from credit first.
          {limits.weeklyLessonsMinor > 0
            ? ` Your weekly lessons cost ${money(limits.weeklyLessonsMinor)}.`
            : ''}
        </Text>
        <View style={s.chips}>
          {limits.presetsMinor.map((preset) => (
            <TouchableOpacity
              key={preset}
              accessibilityRole="button"
              accessibilityState={{ selected: selected === preset }}
              onPress={() => setSelected(preset)}
              style={[s.chip, selected === preset && s.chipSelected]}
            >
              <Text style={s.chipText}>{money(preset)}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {bonus ? (
          <Text accessibilityLiveRegion="polite" style={s.muted}>
            {OFFER_COPY.topUpBonus(bonus, selected, money)}
          </Text>
        ) : null}
        <CardFeeNote policy={cardFee} amountMinor={selected} style={s.muted} />
        {selected !== null && (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => onAddCredit(selected)}
            style={[s.button, busy && s.disabled]}
          >
            <Text style={s.buttonText}>Add {money(selected)}</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={s.card}>
        <Text style={s.title}>Auto-reload</Text>
        {account.savedCard ? (
          <CardFeeNote
            policy={cardFee}
            amountMinor={isOn && current ? current.reloadMinor : null}
            what="Each reload"
            style={s.muted}
          />
        ) : null}
        {!account.savedCard ? (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={onSaveCardOnWeb}
            style={s.secondaryButton}
          >
            <Text style={s.secondaryButtonText}>Save a card on the web to use it</Text>
          </TouchableOpacity>
        ) : isOn && current && !editing ? (
          <>
            <Text style={s.body}>
              Adds {money(current.reloadMinor)} when credit drops below{' '}
              {money(current.thresholdMinor)}.
            </Text>
            <View
              style={s.meterTrack}
              accessibilityLabel={`${money(current.spentThisWeekMinor)} of ${money(current.weeklyCapMinor)} used in the last 7 days`}
            >
              <View
                style={[
                  s.meterFill,
                  {
                    width: `${Math.min(100, (current.spentThisWeekMinor / current.weeklyCapMinor) * 100)}%`,
                  },
                ]}
              />
            </View>
            <Text style={s.muted}>
              {money(current.spentThisWeekMinor)} of {money(current.weeklyCapMinor)} used
              in the last 7 days
            </Text>
            {current.holdReason && (
              <Text style={current.holdReason === 'weekly_cap' ? s.muted : s.error}>
                {HOLD_LABELS[current.holdReason]}
              </Text>
            )}
            <View style={s.row}>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={busy}
                onPress={() => {
                  setConsent(false);
                  setEditing(true);
                }}
                style={[s.secondaryButton, { flex: 1 }, busy && s.disabled]}
              >
                <Text style={s.secondaryButtonText}>Change amounts</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={busy}
                onPress={() =>
                  onSaveAutoReload({
                    currency: account.currency,
                    enabled: false,
                    thresholdMinor: current.thresholdMinor,
                    reloadMinor: current.reloadMinor,
                    weeklyCapMinor: current.weeklyCapMinor,
                  })
                }
                style={[s.secondaryButton, { flex: 1 }, busy && s.disabled]}
              >
                <Text style={s.secondaryButtonText}>Turn off</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <>
            <Text style={s.muted}>
              Keep credit topped up from your saved card, never more than your weekly
              maximum.
            </Text>
            {field('When credit drops below', threshold, setThreshold)}
            {field('Add', reload, setReload)}
            {field('Weekly maximum', cap, setCap)}
            <Text style={s.muted}>
              Add {money(limits.topUpMinMinor)} to {money(limits.topUpMaxMinor)}; weekly
              maximum up to {money(limits.weeklyCapMaxMinor)}.
            </Text>
            {consentText && (
              <TouchableOpacity
                accessibilityRole="checkbox"
                accessibilityState={{ checked: consent }}
                accessibilityLabel={consentText}
                onPress={() => setConsent((value) => !value)}
                style={[s.chip, consent && s.chipSelected, { borderRadius: 12 }]}
              >
                <Text style={s.chipText}>
                  {consent ? '☑ ' : '☐ '}
                  {consentText}
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || !consent || !consentText }}
              disabled={busy || !consent || !consentText}
              onPress={() => {
                onSaveAutoReload({
                  currency: account.currency,
                  enabled: true,
                  thresholdMinor: amounts.thresholdMinor!,
                  reloadMinor: amounts.reloadMinor!,
                  weeklyCapMinor: amounts.weeklyCapMinor!,
                  consentText: consentText!,
                });
                setEditing(false);
              }}
              style={[s.button, (busy || !consent || !consentText) && s.disabled]}
            >
              <Text style={s.buttonText}>
                {isOn ? 'Save amounts' : 'Turn on auto-reload'}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </>
  );
}
