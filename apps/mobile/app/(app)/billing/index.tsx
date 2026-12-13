import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { ChevronLeft } from 'lucide-react-native';
import {
  LESSON_CREDIT_EXPLAINER,
  LESSON_CREDIT_SAFETY_COPY,
  type FamilyBillingAccountVM,
  type SetAutoReloadPayload,
} from '@iconicedu/shared-types';
import { FamilyCreditPanel } from '@/components/billing/family-credit-panel';
import { FamilyLessonSkip } from '@/components/billing/family-lesson-skip';
import { IntroductoryGuarantee } from '@/components/billing/introductory-guarantee';
import { useBillingFamilies } from '@/hooks/use-billing-families';
import {
  fetchFamilyBillingSummary,
  fetchFamilyCreditHistory,
  quoteFamilyItems,
  quoteFamilyPayAll,
  setFamilyAutoReload,
  startAddFamilyCredit,
  startFamilyItemsPayment,
  startFamilyPayAll,
} from '@/lib/api/billing';
import { classroomCostLine } from '@/lib/billing/classroom-cost';
import { ApiError } from '@/lib/api/http-client';
import { formatMinor, webAppUrl, webReturnPath } from '@/lib/billing/billing-format';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';

const DOCUMENT_LABELS = {
  credit_top_up: 'Top-up',
  catch_up_top_up: 'Catch-up top-up',
  lessons_bill: 'Lessons bill',
  credit_note: 'Credit note',
} as const;

function AccountCard({
  account,
  canPay,
  busy,
  onPay,
  onRequestRefund,
  showCreditSafetyCopy,
  averageLessonMinor,
  s,
}: {
  account: FamilyBillingAccountVM;
  canPay: boolean;
  busy: boolean;
  onPay: () => void;
  onRequestRefund?: () => void;
  showCreditSafetyCopy: boolean;
  averageLessonMinor: number;
  s: ReturnType<typeof makeBillingStyles>;
}) {
  return (
    <View style={s.card}>
      <Text style={s.muted}>Owed now</Text>
      <Text style={s.amount}>{formatMinor(account.totalDueMinor, account.currency)}</Text>
      <Text style={s.muted}>
        Credit available{' '}
        {formatMinor(
          account.availableCreditMinor + account.promoCreditMinor,
          account.currency,
        )}
        {account.reservedCreditMinor > 0
          ? ` · ${formatMinor(account.reservedCreditMinor, account.currency)} set aside for booked lessons`
          : ''}
      </Text>
      {showCreditSafetyCopy && (
        <>
          {averageLessonMinor > 0 && (
            <Text style={s.muted}>
              ≈{' '}
              {Math.floor(
                (account.availableCreditMinor + account.promoCreditMinor) /
                  averageLessonMinor,
              )}{' '}
              lessons at your current average scheduled rate. Actual lesson prices may
              differ.
            </Text>
          )}
          <Text style={s.muted}>
            Paid credit {formatMinor(account.availableCreditMinor, account.currency)} ·
            refundable while unused and available
          </Text>
          {account.promoCreditMinor > 0 && (
            <Text style={s.muted}>
              Promotional credit {formatMinor(account.promoCreditMinor, account.currency)}{' '}
              · not refundable
            </Text>
          )}
          <Text style={s.muted}>{LESSON_CREDIT_SAFETY_COPY.available}</Text>
          <Text style={s.muted}>{LESSON_CREDIT_SAFETY_COPY.neverExpires}</Text>
          {account.availableCreditMinor > 0 && onRequestRefund && (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={onRequestRefund}
              style={s.secondaryButton}
            >
              <Text style={s.secondaryButtonText}>Request refund on web</Text>
            </TouchableOpacity>
          )}
        </>
      )}
      {account.savedCard?.autopay && (
        <Text style={s.muted}>
          Autopay is on
          {account.savedCard.last4 ? ` (card ending ${account.savedCard.last4})` : ''}
          {account.savedCard.autopayPaused ? ', but paused after failed charges' : ''}.
        </Text>
      )}
      {account.openItems.map((item) => (
        <View key={item.id} style={s.row}>
          <Text style={[s.body, { flex: 1 }]}>{item.description}</Text>
          <Text style={s.body}>
            {formatMinor(item.outstandingMinor, account.currency)}
          </Text>
        </View>
      ))}
      {account.totalDueMinor > 0 && canPay && (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={onPay}
          style={[s.button, busy && s.disabled]}
        >
          <Text style={s.buttonText}>
            Pay {formatMinor(account.totalDueMinor, account.currency)}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

/**
 * Family Billing (TASK-020 on mobile): what is owed, credit, bills and
 * payments, adding credit and auto-reload. Paying and adding credit open
 * Stripe Checkout in the browser (DEP-005); saving a card, autopay and refunds
 * are managed on the web Billing page.
 */
export default function BillingScreen() {
  const router = useRouter();
  const showCreditSafetyCopy = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableCreditSafetyCopy,
  );
  const showIntroductoryOffers = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableTutoringIntroductoryOffers,
  );
  const showLessonSelfService = useMobileFeatureFlag(
    mobileFeatureFlagKeys.enableFamilyLessonSelfService,
  );
  // TASK-025 and TASK-022: a billing notice or a classroom opens Billing on a
  // family, with the notice's items preselected or the classroom highlighted.
  const params = useLocalSearchParams<{
    family?: string;
    items?: string;
    classroom?: string;
  }>();
  const linkedItems = useMemo(
    () => (params.items ?? '').split(',').filter(Boolean),
    [params.items],
  );
  const queryClient = useQueryClient();
  const { colors } = useTheme();
  const s = useMemo(() => makeBillingStyles(colors), [colors]);
  const { account, isViewingAsChild } = useFamilyView();
  const orgId = (account?.org_id as string | undefined) ?? '';
  const families = useBillingFamilies(orgId, !isViewingAsChild);
  const familyList = families.data?.families ?? [];
  const [selectedFamilyId, setSelectedFamilyId] = useState<string>();
  const familyId =
    selectedFamilyId ??
    familyList.find((family) => family.familyId === params.family)?.familyId ??
    familyList[0]?.familyId;
  const selectedFamily = familyList.find((family) => family.familyId === familyId);
  const orgSlug = families.data?.orgSlug ?? null;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const summary = useQuery({
    queryKey: ['family-billing-summary', orgId, familyId],
    enabled: Boolean(orgId && familyId),
    queryFn: () => fetchFamilyBillingSummary(orgId, familyId!),
  });

  const creditHistory = useQuery({
    queryKey: ['family-billing-summary', orgId, familyId, 'credit-history'],
    enabled: Boolean(orgId && familyId && selectedFamily?.canManageBilling),
    queryFn: () => fetchFamilyCreditHistory(orgId, familyId!),
  });

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['family-billing-summary', orgId] });
  }, [orgId, queryClient]);

  const pay = useCallback(
    async (currency: string, itemIds?: string[]) => {
      if (!familyId || !orgSlug) return;
      setBusy(true);
      setProblem('');
      try {
        const returnPath = webReturnPath(orgSlug, 'billing');
        const { url } = itemIds?.length
          ? await quoteFamilyItems(orgId, familyId, currency, itemIds).then((quote) =>
              startFamilyItemsPayment(orgId, familyId, {
                currency,
                itemIds,
                quoteVersion: quote.quoteVersion,
                returnPath,
              }),
            )
          : await quoteFamilyPayAll(orgId, familyId, currency).then((quote) =>
              startFamilyPayAll(orgId, familyId, {
                currency,
                quoteVersion: quote.quoteVersion,
                returnPath,
              }),
            );
        await WebBrowser.openBrowserAsync(url);
        await refresh();
      } catch (error) {
        setProblem(
          error instanceof ApiError && error.status < 500
            ? error.message
            : 'Could not start the payment. Try again.',
        );
      } finally {
        setBusy(false);
      }
    },
    [familyId, orgId, orgSlug, refresh],
  );

  const addCredit = useCallback(
    async (currency: string, amountMinor: number) => {
      if (!familyId || !orgSlug) return;
      setBusy(true);
      setProblem('');
      try {
        const { url } = await startAddFamilyCredit(orgId, familyId, {
          currency,
          amountMinor,
          returnPath: webReturnPath(orgSlug, 'billing'),
        });
        await WebBrowser.openBrowserAsync(url);
        await refresh();
      } catch (error) {
        setProblem(
          error instanceof ApiError && error.status < 500
            ? error.message
            : 'Could not start adding credit. Try again.',
        );
      } finally {
        setBusy(false);
      }
    },
    [familyId, orgId, orgSlug, refresh],
  );

  const saveAutoReload = useCallback(
    async (input: SetAutoReloadPayload) => {
      if (!familyId) return;
      setBusy(true);
      setProblem('');
      try {
        const next = await setFamilyAutoReload(orgId, familyId, input);
        queryClient.setQueryData(['family-billing-summary', orgId, familyId], next);
      } catch (error) {
        setProblem(
          error instanceof ApiError && error.status < 500
            ? error.message
            : 'Could not save auto-reload. Try again.',
        );
      } finally {
        setBusy(false);
      }
    },
    [familyId, orgId, queryClient],
  );

  const openWebBilling = useCallback(() => {
    if (!orgSlug) return;
    const family = familyId ? `?family=${encodeURIComponent(familyId)}` : '';
    void WebBrowser.openBrowserAsync(
      webAppUrl(`${webReturnPath(orgSlug, 'billing')}${family}`),
    );
  }, [familyId, orgSlug]);

  const data = summary.data;
  const documents = (data?.accounts ?? [])
    .flatMap((acct) => acct.documents)
    .filter((document) => document.status !== 'draft')
    .slice(0, 12);
  const payments = (data?.accounts ?? []).flatMap((acct) => acct.payments).slice(0, 8);

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.nav}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={s.navBack}
        >
          <ChevronLeft size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.navTitle}>Billing</Text>
      </View>
      <ScrollView
        contentContainerStyle={s.scroll}
        refreshControl={
          <RefreshControl
            refreshing={summary.isRefetching}
            onRefresh={() => void refresh()}
          />
        }
      >
        {(families.isPending || summary.isPending) &&
          Boolean(familyId || families.isPending) && (
            <ActivityIndicator accessibilityLabel="Loading billing" />
          )}
        {!families.isPending && familyList.length === 0 && (
          <View style={s.card}>
            <Text style={s.body}>Billing appears here once you book a class.</Text>
          </View>
        )}
        {familyList.length > 1 && (
          <View style={s.chips}>
            {familyList.map((family) => (
              <TouchableOpacity
                key={family.familyId}
                accessibilityRole="button"
                accessibilityState={{ selected: family.familyId === familyId }}
                onPress={() => setSelectedFamilyId(family.familyId)}
                style={[s.chip, family.familyId === familyId && s.chipSelected]}
              >
                <Text style={s.chipText}>{family.displayName ?? 'Family'}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        {selectedFamily && !selectedFamily.canManageBilling && (
          <View style={s.card}>
            <Text style={s.body}>Billing is managed by another guardian.</Text>
          </View>
        )}
        {summary.isError && (
          <Text style={s.error}>Could not load billing. Pull down to try again.</Text>
        )}
        {problem ? (
          <Text accessibilityRole="alert" style={s.error}>
            {problem}
          </Text>
        ) : null}
        {data?.accounts.map((acct) => (
          <AccountCard
            key={acct.currency}
            account={acct}
            canPay={Boolean(
              data.onlinePayments && orgSlug && selectedFamily?.canManageBilling,
            )}
            busy={busy}
            onPay={() => void pay(acct.currency)}
            onRequestRefund={
              orgSlug && selectedFamily?.canManageBilling ? openWebBilling : undefined
            }
            showCreditSafetyCopy={showCreditSafetyCopy}
            averageLessonMinor={(() => {
              const prices = data.classrooms
                .filter(
                  (classroom) =>
                    classroom.currency === acct.currency &&
                    classroom.status === 'active' &&
                    classroom.paymentOption === 'lesson_credit' &&
                    (classroom.lessonPriceMinor ?? 0) > 0,
                )
                .map((classroom) => classroom.lessonPriceMinor!);
              return prices.length
                ? prices.reduce((total, price) => total + price, 0) / prices.length
                : 0;
            })()}
            s={s}
          />
        ))}
        {data?.onlinePayments &&
          orgSlug &&
          selectedFamily?.canManageBilling &&
          data.accounts.map((acct) => (
            <FamilyCreditPanel
              key={`credit-${acct.currency}`}
              account={acct}
              busy={busy}
              onAddCredit={(amountMinor) => void addCredit(acct.currency, amountMinor)}
              onSaveAutoReload={(input) => void saveAutoReload(input)}
              onSaveCardOnWeb={openWebBilling}
              s={s}
            />
          ))}
        {data?.accounts.map((acct) => {
          const noticeItems = acct.openItems.filter((item) =>
            linkedItems.includes(item.id),
          );
          if (
            !noticeItems.length ||
            noticeItems.length === acct.openItems.length ||
            !data.onlinePayments ||
            !orgSlug ||
            !selectedFamily?.canManageBilling
          )
            return null;
          const total = noticeItems.reduce((sum, item) => sum + item.outstandingMinor, 0);
          return (
            <TouchableOpacity
              key={`notice-${acct.currency}`}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() =>
                void pay(
                  acct.currency,
                  noticeItems.map((item) => item.id),
                )
              }
              style={[s.secondaryButton, busy && s.disabled]}
            >
              <Text style={s.secondaryButtonText}>
                Pay the items from your notice · {formatMinor(total, acct.currency)}
              </Text>
            </TouchableOpacity>
          );
        })}
        {data && data.classrooms.length > 0 && (
          <Text style={s.sectionLabel}>Classrooms</Text>
        )}
        {data?.classrooms.map((classroom) => {
          const highlighted = Boolean(
            params.classroom && classroom.classroomId === params.classroom,
          );
          const acct = data.accounts.find((row) => row.currency === classroom.currency);
          const openIds = (acct?.openItems ?? [])
            .filter((item) => classroom.openDocumentIds?.includes(item.id))
            .map((item) => item.id);
          return (
            <View
              key={classroom.enrollmentId}
              testID={`billing-classroom-${classroom.enrollmentId}`}
              accessibilityState={{ selected: highlighted }}
              style={[s.card, highlighted && s.chipSelected]}
            >
              <Text style={s.title}>
                {classroom.classroomTitle ?? 'Classroom'}
                {classroom.learnerName ? ` · ${classroom.learnerName}` : ''}
              </Text>
              <Text style={s.muted}>
                {classroomCostLine(classroom)}
                {classroom.status === 'paused' ? ' · Paused' : ''}
              </Text>
              {showIntroductoryOffers &&
              familyId &&
              selectedFamily?.canManageBilling &&
              classroom.enrollmentId ? (
                <IntroductoryGuarantee
                  key={`guarantee:${familyId}`}
                  orgId={orgId}
                  familyId={familyId}
                  enrollmentId={classroom.enrollmentId}
                  refreshBilling={summary.refetch}
                  s={s}
                />
              ) : null}
              {showLessonSelfService &&
              familyId &&
              selectedFamily?.canManageBilling &&
              classroom.enrollmentId ? (
                <FamilyLessonSkip
                  key={familyId}
                  orgId={orgId}
                  familyId={familyId}
                  enrollmentId={classroom.enrollmentId}
                  refreshBilling={summary.refetch}
                  s={s}
                />
              ) : null}
              {openIds.length > 0 &&
                data.onlinePayments &&
                orgSlug &&
                selectedFamily?.canManageBilling && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => void pay(classroom.currency, openIds)}
                    style={[s.secondaryButton, busy && s.disabled]}
                  >
                    <Text style={s.secondaryButtonText}>Pay for this classroom</Text>
                  </TouchableOpacity>
                )}
            </View>
          );
        })}
        {data && !data.onlinePayments && (
          <Text style={s.muted}>
            Your organization takes payment another way. Check your bill for how to pay.
          </Text>
        )}
        {data?.classrooms.some(
          (classroom) => classroom.paymentOption === 'lesson_credit',
        ) && (
          <View style={s.card}>
            <Text style={s.title}>{LESSON_CREDIT_EXPLAINER.title}</Text>
            {LESSON_CREDIT_EXPLAINER.points.map((point) => (
              <Text key={point} style={s.muted}>
                {`\u2022 ${point}`}
              </Text>
            ))}
          </View>
        )}
        {documents.length > 0 && <Text style={s.sectionLabel}>Bills and top-ups</Text>}
        {documents.map((document) => (
          <View key={document.id} style={s.card}>
            <View style={s.row}>
              <Text style={s.title}>
                {DOCUMENT_LABELS[document.kind]}
                {document.number !== null ? ` #${document.number}` : ''}
              </Text>
              <Text style={s.body}>
                {formatMinor(document.totalDueMinor, document.currency)}
              </Text>
            </View>
            <Text style={s.muted}>
              {document.periodMonth} · {document.status}
              {document.dueDate && document.status === 'issued'
                ? ` · due ${document.dueDate}`
                : ''}
            </Text>
          </View>
        ))}
        {payments.length > 0 && <Text style={s.sectionLabel}>Payments</Text>}
        {payments.map((payment) => (
          <View key={payment.id} style={[s.card, s.row]}>
            <Text style={s.body}>
              {(payment.paidAt ?? payment.createdAt).slice(0, 10)}
            </Text>
            <Text style={s.body}>
              {formatMinor(payment.amountMinor, payment.currency)} ·{' '}
              {payment.status === 'paid'
                ? 'Paid'
                : payment.status === 'failed'
                  ? 'Failed'
                  : payment.status === 'open'
                    ? 'Processing'
                    : 'Not completed'}
            </Text>
          </View>
        ))}
        {(creditHistory.data?.lessons.length ?? 0) > 0 && (
          <Text style={s.sectionLabel}>Lesson credit history</Text>
        )}
        {creditHistory.data?.lessons.map((lesson) => (
          <View key={`${lesson.enrollmentId}:${lesson.occurrenceKey}`} style={s.card}>
            <View style={s.row}>
              <Text style={s.title}>
                {lesson.learnerName ? `${lesson.learnerName}: ` : ''}
                {lesson.lessonDate}
              </Text>
              <Text style={s.body}>
                {formatMinor(lesson.amountMinor, creditHistory.data!.currency)} ·{' '}
                {lesson.status === 'paid' ? 'Paid' : 'Not paid yet'}
              </Text>
            </View>
            <Text style={s.muted}>
              {lesson.sources
                .map(
                  (source) =>
                    `${source.label}${source.reference ? ` (${source.reference})` : ''}: ${formatMinor(
                      source.amountMinor,
                      creditHistory.data!.currency,
                    )}`,
                )
                .join(' · ')}
            </Text>
          </View>
        ))}
        {(creditHistory.data?.legacyPayments.length ?? 0) > 0 && (
          <Text style={s.sectionLabel}>Earlier payment link payments</Text>
        )}
        {creditHistory.data?.legacyPayments.map((payment) => (
          <View key={payment.id} style={s.card}>
            <View style={s.row}>
              <Text style={s.body}>{payment.paidOn}</Text>
              <Text style={s.body}>
                {formatMinor(payment.amountMinor, payment.currency)}
              </Text>
            </View>
            <Text style={s.muted}>
              {[
                payment.creditMinor
                  ? `${formatMinor(payment.creditMinor, payment.currency)} kept as credit`
                  : '',
                payment.billAppliedMinor
                  ? `${formatMinor(payment.billAppliedMinor, payment.currency)} paid a bill`
                  : '',
                payment.historicalMinor
                  ? `${formatMinor(payment.historicalMinor, payment.currency)} paid earlier lessons`
                  : '',
                payment.refundedMinor
                  ? `${formatMinor(payment.refundedMinor, payment.currency)} refunded`
                  : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
        ))}
        {orgSlug && selectedFamily?.canManageBilling && (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={openWebBilling}
            style={s.secondaryButton}
          >
            <Text style={s.secondaryButtonText}>
              Card, autopay and refunds on the web
            </Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
