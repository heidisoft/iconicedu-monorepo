import React, { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { CheckCircle2, Receipt } from 'lucide-react-native';
import {
  BILLING_COPY,
  formatCalendarDate,
  nextAutopayCharge,
  type FamilyBillingAccountVM,
} from '@iconicedu/shared-types';
import { formatMinor } from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { SectionIcon } from './billing-parts';

const FIRST_ITEMS = 4;

/** Today where the family is; only for wording, the API decides what is due. */
export const localToday = () => new Date().toLocaleDateString('en-CA');

/** Nothing owed. */
export function PaidUpCard({ s }: { s: BookingStyles }) {
  const { colors } = useTheme();
  return (
    <View style={s.paidUp}>
      <SectionIcon icon={CheckCircle2} background={colors.card} color={colors.primary} />
      <View style={[s.grow, s.group]}>
        <Text accessibilityRole="header" style={s.weekly}>
          {BILLING_COPY.paidUp}
        </Text>
        <Text style={s.body}>{BILLING_COPY.paidUpNote}</Text>
      </View>
    </View>
  );
}

/**
 * The first thing on Billing (ADR-041), as on the web: what is owed, by when, one
 * button to pay it, and what it is for. A notice's items are marked and can be paid
 * alone.
 */
export function BillingStatusCard({
  account,
  onlinePayments,
  canPay,
  busy,
  noticeItemIds,
  cardOptions,
  onPay,
  s,
}: {
  account: FamilyBillingAccountVM;
  onlinePayments: boolean;
  canPay: boolean;
  busy: boolean;
  noticeItemIds: string[];
  /** What paying also sets up, for every pay button here. */
  cardOptions: React.ReactNode;
  /** Everything due, or only these items. */
  onPay: (itemIds?: string[]) => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const money = (minor: number) => formatMinor(minor, account.currency);
  const items = account.openItems;
  const notice = items.filter((item) => noticeItemIds.includes(item.id));
  const [showAll, setShowAll] = useState(notice.length > 0);

  const today = localToday();
  const due = items.map((item) => item.dueDate).sort()[0];
  const card = account.savedCard;
  const charge =
    onlinePayments && card?.autopay && !card.autopayPaused
      ? nextAutopayCharge(items, today)
      : null;
  const shown = showAll ? items : items.slice(0, FIRST_ITEMS);

  return (
    <View style={s.card}>
      <View style={[s.inline, { gap: 14 }]}>
        <SectionIcon icon={Receipt} background={colors.peach} color={colors.peachFg} />
        <View style={[s.grow, s.group]}>
          <Text accessibilityRole="header" style={s.stepTitle}>
            {BILLING_COPY.toPay(money(account.totalDueMinor))}
          </Text>
          {due ? (
            <Text style={[s.muted, due < today && s.late]}>
              {BILLING_COPY.due(formatCalendarDate(due), due < today)}
            </Text>
          ) : null}
        </View>
      </View>
      {charge ? (
        <Text style={s.muted}>
          Autopay takes {money(charge.amountMinor)} from your card{' '}
          {charge.dueNow ? 'within a day' : `on ${formatCalendarDate(charge.dueDate)}`}.
          You don’t need to do anything.
        </Text>
      ) : null}
      {canPay ? cardOptions : null}
      {canPay ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled: busy, busy }}
          disabled={busy}
          onPress={() => onPay()}
          style={[s.button, busy && s.disabled]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.actionForeground} />
          ) : null}
          <Text style={s.buttonText}>Pay {money(account.totalDueMinor)}</Text>
        </TouchableOpacity>
      ) : null}
      {canPay && notice.length > 0 && notice.length < items.length ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => onPay(notice.map((item) => item.id))}
          style={[s.secondaryButton, busy && s.disabled]}
        >
          <Text style={s.secondaryButtonText}>
            Pay the items from your notice ·{' '}
            {money(notice.reduce((sum, item) => sum + item.outstandingMinor, 0))}
          </Text>
        </TouchableOpacity>
      ) : null}

      {items.length ? (
        <View style={{ gap: 10 }}>
          <Text style={s.title}>What this is for</Text>
          {shown.map((item) => (
            <View
              key={item.id}
              style={[
                s.row,
                notice.includes(item) && {
                  borderRadius: 14,
                  backgroundColor: colors.primarySubtle,
                  padding: 12,
                },
              ]}
            >
              <View style={[s.grow, s.group]}>
                <Text style={s.body}>{item.description}</Text>
                <Text style={s.muted}>Due {formatCalendarDate(item.dueDate)}</Text>
              </View>
              <Text style={s.summaryValue}>{money(item.outstandingMinor)}</Text>
              {/* Lessons already taken are part of every payment, so only bills stand alone. */}
              {canPay && item.kind === 'document' && items.length > 1 ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Pay only ${item.description}`}
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  hitSlop={6}
                  onPress={() => onPay([item.id])}
                  style={[s.small, busy && s.disabled]}
                >
                  <Text style={s.smallText}>Pay</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ))}
          {items.length > FIRST_ITEMS ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: showAll }}
              hitSlop={10}
              onPress={() => setShowAll((open) => !open)}
            >
              <Text style={s.smallText}>
                {showAll ? 'Show fewer' : `Show all ${items.length}`}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
      {onlinePayments ? null : (
        <Text style={s.muted}>
          Your academy takes payment directly. Contact them to pay.
        </Text>
      )}
    </View>
  );
}
