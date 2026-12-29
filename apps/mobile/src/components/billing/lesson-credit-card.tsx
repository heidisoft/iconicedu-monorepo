import React, { useState } from 'react';
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { PiggyBank } from 'lucide-react-native';
import {
  BILLING_COPY,
  LESSON_CREDIT_EXPLAINER,
  LESSON_CREDIT_SAFETY_COPY,
  OFFER_COPY,
  offerPercent,
  topUpBonusMinor,
  type CreditLimitsVM,
  type FamilyBillingAccountVM,
  type FamilyBillingClassroomVM,
  type FamilyOffersVM,
} from '@iconicedu/shared-types';
import { formatMinor, parseMajorToMinor } from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { Bullets, Disclosure, Figure, SectionIcon, Summary } from './billing-parts';

/** Whole lessons the credit covers at the average price now; 0 when nothing is priced. */
function lessonsCovered(creditMinor: number, classrooms: FamilyBillingClassroomVM[]) {
  const prices = classrooms
    .filter((row) => row.status === 'active' && row.paymentOption === 'lesson_credit')
    .map((row) => row.lessonPriceMinor ?? 0)
    .filter((price) => price > 0);
  if (!prices.length) return 0;
  return Math.floor(
    creditMinor / (prices.reduce((sum, price) => sum + price, 0) / prices.length),
  );
}

/**
 * The family's lesson credit (ADR-041), as on the web: the balance, adding more, and
 * how it works when asked. Asking for it back is on the web Billing page.
 */
export function LessonCreditCard({
  account,
  classrooms,
  canAdd,
  busy,
  bonus,
  cardOptions,
  onAddCredit,
  onRequestRefund,
  s,
}: {
  account: FamilyBillingAccountVM;
  /** Only this account's currency. */
  classrooms: FamilyBillingClassroomVM[];
  canAdd: boolean;
  busy: boolean;
  /** ADR-024: extra credit on a large enough top-up, once a month. */
  bonus?: FamilyOffersVM['topUpBonus'];
  /** What adding credit also sets up, above its button. */
  cardOptions?: React.ReactNode;
  onAddCredit: (amountMinor: number) => void;
  onRequestRefund?: () => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const money = (minor: number) => formatMinor(minor, account.currency);
  const usableMinor = account.availableCreditMinor + account.promoCreditMinor;
  const paysAhead = classrooms.some((row) => row.paymentOption === 'lesson_credit');
  const limits = canAdd ? account.creditLimits : null;
  if (!paysAhead && !limits && !usableMinor && !account.reservedCreditMinor) return null;
  const covered = lessonsCovered(usableMinor, classrooms);

  return (
    <View style={s.card}>
      <View style={[s.inline, { alignItems: 'flex-start', gap: 14 }]}>
        <SectionIcon icon={PiggyBank} background={colors.lime} color={colors.limeFg} />
        <View style={[s.grow, { gap: 2 }]}>
          <Text accessibilityRole="header" style={s.title}>
            Lesson credit
          </Text>
          <Text style={s.amount}>{money(usableMinor)}</Text>
          {covered > 0 ? (
            <Text style={s.muted}>
              Enough for about {covered} {covered === 1 ? 'lesson' : 'lessons'}
            </Text>
          ) : null}
        </View>
      </View>
      <Text style={s.muted}>{BILLING_COPY.credit}</Text>
      {account.reservedCreditMinor > 0 ? (
        <Figure
          label="Set aside for lessons already booked"
          value={money(account.reservedCreditMinor)}
          s={s}
        />
      ) : null}
      {account.promoCreditMinor > 0 ? (
        <>
          <Figure
            label="Credit you paid for"
            value={money(account.availableCreditMinor)}
            s={s}
          />
          <Figure
            label="Free credit from the academy (can’t be refunded)"
            value={money(account.promoCreditMinor)}
            s={s}
          />
        </>
      ) : null}
      {limits ? (
        <AddCredit
          account={account}
          limits={limits}
          busy={busy}
          bonus={bonus}
          cardOptions={cardOptions}
          onAddCredit={onAddCredit}
          s={s}
        />
      ) : null}
      {limits || paysAhead ? (
        <Disclosure title="How credit works" s={s}>
          <View style={s.inset}>
            <Text style={s.title}>{LESSON_CREDIT_EXPLAINER.title}</Text>
            <Bullets
              lines={[
                ...LESSON_CREDIT_EXPLAINER.points,
                `Credit never expires. ${LESSON_CREDIT_SAFETY_COPY.refund}`,
              ]}
              s={s}
            />
          </View>
        </Disclosure>
      ) : null}
      {account.availableCreditMinor > 0 && onRequestRefund ? (
        <TouchableOpacity
          accessibilityRole="button"
          hitSlop={10}
          onPress={onRequestRefund}
          style={{ alignSelf: 'flex-start' }}
        >
          <Text style={s.muted}>Request refund on web</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

/** Quick amounts from the family's weekly lessons, or any amount within the limits. */
function AddCredit({
  account,
  limits,
  busy,
  bonus,
  cardOptions,
  onAddCredit,
  s,
}: {
  account: FamilyBillingAccountVM;
  limits: CreditLimitsVM;
  busy: boolean;
  bonus?: FamilyOffersVM['topUpBonus'];
  cardOptions?: React.ReactNode;
  onAddCredit: (amountMinor: number) => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const presets = limits.presetsMinor;
  const [selected, setSelected] = useState<number | 'other'>(
    presets[1] ?? presets[0] ?? 'other',
  );
  const [custom, setCustom] = useState('');
  const [missing, setMissing] = useState(false);
  const money = (minor: number) => formatMinor(minor, account.currency);
  const amount =
    selected === 'other' ? parseMajorToMinor(custom, account.currency) : selected;
  const valid =
    amount !== null && amount >= limits.topUpMinMinor && amount <= limits.topUpMaxMinor;
  const earns = (minor: number) =>
    Boolean(bonus && !bonus.usedThisMonth && minor >= bonus.minAmountMinor);
  const range = `${money(limits.topUpMinMinor)} to ${money(limits.topUpMaxMinor)}`;
  const showError = missing && !valid;
  const weeks = (minor: number) => {
    if (limits.weeklyLessonsMinor <= 0) return null;
    const count = Math.floor(minor / limits.weeklyLessonsMinor);
    return count < 1 ? null : `About ${count} ${count === 1 ? 'week' : 'weeks'}`;
  };
  // A bill to pay comes first on the page, and keeps the strongest button.
  const quiet = account.totalDueMinor > 0;

  const tile = (value: number | 'other', label: string, note: string | null) => (
    <TouchableOpacity
      key={value}
      accessibilityRole="radio"
      accessibilityLabel={note ? `${label}, ${note}` : label}
      accessibilityState={{ checked: selected === value, disabled: busy }}
      disabled={busy}
      onPress={() => {
        setSelected(value);
        setMissing(false);
      }}
      style={[s.tile, selected === value && s.optionSelected]}
    >
      <Text style={s.weekly}>{label}</Text>
      {note ? <Text style={s.muted}>{note}</Text> : null}
    </TouchableOpacity>
  );

  return (
    <View style={{ gap: 14 }}>
      <Text style={s.title}>Add credit</Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Amount to add"
        style={[s.chips, { gap: 10 }]}
      >
        {presets.map((preset) =>
          tile(
            preset,
            money(preset),
            earns(preset) ? `+${offerPercent(bonus!.basisPoints)} extra` : weeks(preset),
          ),
        )}
        {tile('other', 'Other', 'Any amount')}
      </View>
      {selected === 'other' ? (
        <View style={{ gap: 6 }}>
          <TextInput
            accessibilityLabel="Other amount"
            keyboardType="decimal-pad"
            placeholder={String(limits.topUpMinMinor / 100)}
            placeholderTextColor={colors.textMuted}
            value={custom}
            onChangeText={setCustom}
            style={[s.input, showError && { borderColor: colors.coral }]}
          />
          <Text
            accessibilityRole={showError ? 'alert' : undefined}
            style={showError ? s.error : s.muted}
          >
            {showError ? `Enter an amount from ${range}.` : range}
          </Text>
        </View>
      ) : null}
      {limits.weeklyLessonsMinor > 0 ? (
        <Text style={s.muted}>
          Your weekly lessons cost {money(limits.weeklyLessonsMinor)}.
        </Text>
      ) : null}
      {bonus ? (
        <Text accessibilityLiveRegion="polite" style={s.muted}>
          {OFFER_COPY.topUpBonus(bonus, valid ? amount : null, money)}
        </Text>
      ) : null}
      {valid ? (
        <Summary
          rows={[
            ['Credit to add', money(amount)],
            ...(earns(amount)
              ? [
                  [
                    `${bonus!.label}, free`,
                    `+${money(topUpBonusMinor(amount, bonus!.basisPoints))}`,
                  ] as const,
                ]
              : []),
          ]}
          totalLabel="Total due"
          total={money(amount)}
          s={s}
        />
      ) : null}
      {cardOptions}
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ disabled: busy, busy }}
        disabled={busy}
        onPress={() => (valid ? onAddCredit(amount) : setMissing(true))}
        style={[quiet ? s.secondaryButton : s.button, busy && s.disabled]}
      >
        {busy && !quiet ? (
          <ActivityIndicator size="small" color={colors.actionForeground} />
        ) : null}
        <Text style={quiet ? s.secondaryButtonText : s.buttonText}>
          Continue to payment
        </Text>
      </TouchableOpacity>
    </View>
  );
}
