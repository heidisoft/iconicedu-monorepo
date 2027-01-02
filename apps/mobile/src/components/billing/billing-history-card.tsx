import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import {
  formatCalendarDate,
  type FamilyBillingAccountVM,
  type FamilyCreditHistoryVM,
} from '@iconicedu/shared-types';
import { fetchFamilyCreditHistory } from '@/lib/api/billing';
import { formatMinor } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

type Styles = ReturnType<typeof makeBillingStyles>;

const TABS = [
  { key: 'bills', label: 'Bills' },
  { key: 'payments', label: 'Payments' },
  { key: 'lessons', label: 'Lessons paid' },
] as const;
type HistoryTab = (typeof TABS)[number]['key'];

const DOCUMENT_LABELS = {
  credit_top_up: 'Top-up',
  catch_up_top_up: 'Catch-up top-up',
  lessons_bill: 'Lessons bill',
  credit_note: 'Credit note',
} as const;

const DOCUMENT_STATUS_LABELS = {
  draft: 'Draft',
  issued: 'To pay',
  paid: 'Paid',
  void: 'Cancelled',
} as const;

const PAYMENT_LABELS = {
  checkout: 'Payment',
  autopay: 'Autopay',
  staff_record: 'Recorded payment',
  legacy_link: 'Earlier payment link',
  auto_reload: 'Auto-reload',
} as const;

const PAYMENT_STATUS_LABELS = {
  open: 'Processing',
  paid: 'Paid',
  failed: 'Failed',
  expired: 'Not completed',
} as const;

const day = (date: string) => formatCalendarDate(date.slice(0, 10));

function HistoryRow({
  title,
  detail,
  amount,
  status,
  s,
}: {
  title: string;
  detail?: string;
  amount: string;
  status?: string;
  s: Styles;
}) {
  return (
    <View style={s.historyRow}>
      <View style={s.row}>
        <Text style={[s.body, { flex: 1, fontWeight: '600' }]}>{title}</Text>
        <Text style={s.body}>{amount}</Text>
      </View>
      {detail || status ? (
        <View style={s.row}>
          <Text style={[s.muted, { flex: 1 }]}>{detail}</Text>
          {status ? <Text style={s.muted}>{status}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

function LessonsPaid({ history, s }: { history: FamilyCreditHistoryVM; s: Styles }) {
  if (!history.lessons.length && !history.legacyPayments.length)
    return <Text style={s.muted}>Lessons show here once they are paid for.</Text>;
  return (
    <>
      {history.lessons.map((lesson) => (
        <HistoryRow
          key={`${lesson.enrollmentId}:${lesson.occurrenceKey}`}
          title={`${lesson.learnerName ? `${lesson.learnerName}: ` : ''}${
            lesson.classroomTitle ?? 'Lesson'
          } on ${day(lesson.lessonDate)}`}
          detail={lesson.sources
            .map(
              (source) =>
                `${source.label}${
                  source.reference ? ` (${source.reference})` : ''
                }: ${formatMinor(source.amountMinor, history.currency)}`,
            )
            .join(' · ')}
          amount={formatMinor(lesson.amountMinor, history.currency)}
          status={lesson.status === 'paid' ? 'Paid' : 'Not paid yet'}
          s={s}
        />
      ))}
      {history.legacyPayments.length > 0 ? (
        <Text style={s.title}>Earlier payment link payments</Text>
      ) : null}
      {history.legacyPayments.map((payment) => {
        const money = (minor: number) => formatMinor(minor, payment.currency);
        return (
          <HistoryRow
            key={payment.id}
            title={`Paid ${day(payment.paidOn)}`}
            detail={[
              payment.creditMinor ? `${money(payment.creditMinor)} kept as credit` : '',
              payment.billAppliedMinor
                ? `${money(payment.billAppliedMinor)} paid a bill`
                : '',
              payment.historicalMinor
                ? `${money(payment.historicalMinor)} paid earlier lessons`
                : '',
              payment.refundedMinor ? `${money(payment.refundedMinor)} refunded` : '',
            ]
              .filter(Boolean)
              .join(' · ')}
            amount={money(payment.amountMinor)}
            s={s}
          />
        );
      })}
    </>
  );
}

/**
 * What a family looks up now and then, one tab each (ADR-041). Which payment paid each
 * lesson is only read when its tab opens, and only for a guardian who manages billing.
 */
export function BillingHistoryCard({
  orgId,
  familyId,
  accounts,
  canManage,
  s,
}: {
  orgId: string;
  familyId: string;
  accounts: FamilyBillingAccountVM[];
  canManage: boolean;
  s: Styles;
}) {
  const [tab, setTab] = useState<HistoryTab>('bills');
  const creditHistory = useQuery({
    // Under the summary's key, so a payment refreshes both.
    queryKey: ['family-billing-summary', orgId, familyId, 'credit-history'],
    enabled: canManage && tab === 'lessons',
    queryFn: () => fetchFamilyCreditHistory(orgId, familyId),
  });
  const documents = accounts
    .flatMap((account) => account.documents)
    .filter((document) => document.status !== 'draft');
  const payments = accounts.flatMap((account) => account.payments);

  return (
    <View style={s.card}>
      <Text accessibilityRole="header" style={s.title}>
        History
      </Text>
      <View accessibilityRole="tablist" style={s.chips}>
        {TABS.filter(({ key }) => key !== 'lessons' || canManage).map(
          ({ key, label }) => (
            <TouchableOpacity
              key={key}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: tab === key }}
              onPress={() => setTab(key)}
              style={[s.chip, tab === key && s.chipSelected]}
            >
              <Text style={s.chipText}>{label}</Text>
            </TouchableOpacity>
          ),
        )}
      </View>

      {tab === 'bills' && !documents.length ? (
        <Text style={s.muted}>No bills yet.</Text>
      ) : null}
      {tab === 'bills'
        ? documents.map((document) => (
            <HistoryRow
              key={document.id}
              title={`${DOCUMENT_LABELS[document.kind]}${
                document.number === null ? '' : ` #${document.number}`
              }`}
              detail={document.dueDate ? `Due ${day(document.dueDate)}` : undefined}
              amount={formatMinor(
                document.kind === 'credit_note'
                  ? -document.subtotalMinor
                  : document.totalDueMinor,
                document.currency,
              )}
              status={
                // Money given back is never "To pay".
                document.kind === 'credit_note' && document.status === 'issued'
                  ? 'Credited'
                  : DOCUMENT_STATUS_LABELS[document.status]
              }
              s={s}
            />
          ))
        : null}

      {tab === 'payments' && !payments.length ? (
        <Text style={s.muted}>No payments yet.</Text>
      ) : null}
      {tab === 'payments'
        ? payments.map((payment) => (
            <HistoryRow
              key={payment.id}
              title={PAYMENT_LABELS[payment.origin]}
              detail={day(payment.paidAt ?? payment.createdAt)}
              amount={formatMinor(payment.amountMinor, payment.currency)}
              status={PAYMENT_STATUS_LABELS[payment.status]}
              s={s}
            />
          ))
        : null}

      {tab === 'lessons' && creditHistory.isPending ? (
        <Text style={s.muted}>Loading…</Text>
      ) : null}
      {tab === 'lessons' && creditHistory.isError && !creditHistory.data ? (
        <Text accessibilityRole="alert" style={s.error}>
          Could not load which payment paid each lesson. Pull down to try again.
        </Text>
      ) : null}
      {tab === 'lessons' && creditHistory.data ? (
        <LessonsPaid history={creditHistory.data} s={s} />
      ) : null}
    </View>
  );
}
