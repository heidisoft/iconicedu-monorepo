import React, { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { ChevronLeft } from 'lucide-react-native';
import {
  AUTOPAY_CONSENT_TEXT,
  billingCardOffer,
  CHECKOUT_CARD_DEFAULTS,
  checkoutCardPayload,
  type CheckoutCardPayload,
  type FamilyBillingAccountVM,
  type FamilyBillingSummaryVM,
  type SetAutoReloadPayload,
} from '@iconicedu/shared-types';
import { BillingSkeleton } from '@/components/skeletons';
import { AutomaticPaymentsCard } from '@/components/billing/automatic-payments-card';
import { BillingStatusCard, PaidUpCard } from '@/components/billing/billing-status-card';
import { ChoicePill } from '@/components/billing/booking-steps';
import { ExperimentalBillingNotice } from '@/components/billing/experimental-billing-notice';
import { LessonCreditCard } from '@/components/billing/lesson-credit-card';
import { BillingHistoryCard } from '@/components/billing/billing-history-card';
import { FamilyCurrencyCard } from '@/components/billing/family-currency-card';
import { CheckoutCardOptions } from '@/components/billing/checkout-card-options';
import { MonthlyOffersCard } from '@/components/billing/monthly-offers-card';
import { FamilyClassOffers } from '@/components/billing/family-class-offers';
import { FamilyLessonProposals } from '@/components/billing/family-lesson-proposals';
import { IntroductoryGuarantee } from '@/components/billing/introductory-guarantee';
import { useBillingFamilies } from '@/hooks/use-billing-families';
import {
  fetchFamilyBillingSummary,
  quoteFamilyItems,
  quoteFamilyPayAll,
  removeFamilyCard,
  setFamilyAutopay,
  setFamilyAutoReload,
  startAddFamilyCredit,
  startFamilyCardSetup,
  startFamilyItemsPayment,
  startFamilyPayAll,
} from '@/lib/api/billing';
import { classroomCostLine } from '@/lib/billing/classroom-cost';
import { ApiError } from '@/lib/api/http-client';
import { webAppUrl, webReturnPath } from '@/lib/billing/billing-format';
import { openCheckout } from '@/lib/billing/open-checkout';
import { makeBookingStyles } from '@/lib/billing/booking-screen-styles';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';

const classTitle = (classroom: FamilyBillingSummaryVM['classrooms'][number]) =>
  `${classroom.classroomTitle ?? 'Classroom'}${
    classroom.learnerName ? ` · ${classroom.learnerName}` : ''
  }`;

/**
 * Family Billing (TASK-020 on mobile): anything waiting for an answer, what is owed,
 * credit, how the family pays, then History, in the shape of the web page (ADR-041).
 * Lessons are counted and changed in their classroom, not here. Paying, adding credit
 * and saving a card open the pay page in the browser (DEP-005); refunds and statements
 * are on the web Billing page.
 */
export default function BillingScreen() {
  const router = useRouter();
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
  const s = useMemo(() => makeBookingStyles(colors), [colors]);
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
  // What a payment also sets up; one answer for the whole page, ticked to start with.
  const [cardChoices, setCardChoices] = useState(CHECKOUT_CARD_DEFAULTS);

  const summary = useQuery({
    queryKey: ['family-billing-summary', orgId, familyId],
    enabled: Boolean(orgId && familyId),
    queryFn: () => fetchFamilyBillingSummary(orgId, familyId!),
  });

  // An in-page payment the API already reports as not taken (ADR-030).
  const reportCheckout = useCallback(
    (state: Awaited<ReturnType<typeof openCheckout>>) => {
      if (state?.state === 'failed')
        setProblem("The payment didn't go through. Nothing was charged.");
      else if (state?.state === 'expired')
        setProblem('That payment page closed. Start again to pay.');
    },
    [],
  );

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['family-billing-summary', orgId] });
  }, [orgId, queryClient]);

  const pay = useCallback(
    // `card`: only from a button beside the terms, so nothing is accepted unseen.
    async (currency: string, itemIds?: string[], card: CheckoutCardPayload = {}) => {
      if (!familyId || !orgSlug) return;
      setBusy(true);
      setProblem('');
      try {
        const returnPath = webReturnPath(orgSlug, 'billing');
        const start = itemIds?.length
          ? await quoteFamilyItems(orgId, familyId, currency, itemIds).then((quote) =>
              startFamilyItemsPayment(orgId, familyId, {
                currency,
                itemIds,
                quoteVersion: quote.quoteVersion,
                returnPath,
                ui: 'in_page',
                ...card,
              }),
            )
          : await quoteFamilyPayAll(orgId, familyId, currency).then((quote) =>
              startFamilyPayAll(orgId, familyId, {
                currency,
                quoteVersion: quote.quoteVersion,
                returnPath,
                ui: 'in_page',
                ...card,
              }),
            );
        reportCheckout(await openCheckout(orgId, start));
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
    [familyId, orgId, orgSlug, refresh, reportCheckout],
  );

  const addCredit = useCallback(
    async (currency: string, amountMinor: number, card: CheckoutCardPayload) => {
      if (!familyId || !orgSlug) return;
      setBusy(true);
      setProblem('');
      try {
        const start = await startAddFamilyCredit(orgId, familyId, {
          currency,
          amountMinor,
          returnPath: webReturnPath(orgSlug, 'billing'),
          ui: 'in_page',
          ...card,
        });
        reportCheckout(await openCheckout(orgId, start));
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
    [familyId, orgId, orgSlug, refresh, reportCheckout],
  );

  const saveAutomatic = useCallback(
    async (save: () => Promise<FamilyBillingSummaryVM>, failure: string) => {
      setBusy(true);
      setProblem('');
      try {
        const next = await save();
        queryClient.setQueryData(['family-billing-summary', orgId, familyId], next);
      } catch (error) {
        setProblem(
          error instanceof ApiError && error.status < 500 ? error.message : failure,
        );
      } finally {
        setBusy(false);
      }
    },
    [familyId, orgId, queryClient],
  );

  const saveAutoReload = (input: SetAutoReloadPayload) =>
    saveAutomatic(
      () => setFamilyAutoReload(orgId, familyId!, input),
      'Could not save auto-reload. Try again.',
    );

  const saveAutopay = (currency: string, enabled: boolean) =>
    saveAutomatic(
      () =>
        setFamilyAutopay(orgId, familyId!, {
          currency,
          enabled,
          consentText: enabled ? AUTOPAY_CONSENT_TEXT : undefined,
        }),
      'Could not change autopay. Try again.',
    );

  const saveCard = async (currency: string) => {
    if (!familyId || !orgSlug) return;
    setBusy(true);
    setProblem('');
    try {
      const start = await startFamilyCardSetup(orgId, familyId, {
        currency,
        returnPath: webReturnPath(orgSlug, 'billing'),
        ui: 'in_page',
      });
      const saved = await openCheckout(orgId, start, { purpose: 'card' });
      if (saved?.state === 'failed') setProblem('Your card was not saved. Try again.');
      await refresh();
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.status < 500
          ? error.message
          : 'Could not open the card page. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const removeCard = (methodId: string) =>
    saveAutomatic(
      () => removeFamilyCard(orgId, familyId!, methodId),
      'Could not remove the card. Try again.',
    );

  const openWebBilling = useCallback(() => {
    if (!orgSlug) return;
    const family = familyId ? `?family=${encodeURIComponent(familyId)}` : '';
    void WebBrowser.openBrowserAsync(
      webAppUrl(`${webReturnPath(orgSlug, 'billing')}${family}`),
    );
  }, [familyId, orgSlug]);

  const acceptedFor = (acct: FamilyBillingAccountVM, forCredit: boolean) =>
    checkoutCardPayload(billingCardOffer(acct, forCredit), cardChoices, acct.currency);
  const cardOptions = (acct: FamilyBillingAccountVM, forCredit: boolean) => (
    <CheckoutCardOptions
      offer={billingCardOffer(acct, forCredit)}
      choices={cardChoices}
      onChange={setCardChoices}
      currency={acct.currency}
      disabled={busy}
      paying
      // It sits inside a card here, so it is a quieter box.
      s={{ ...s, card: s.inset }}
    />
  );

  const data = summary.data;
  const canManage = Boolean(selectedFamily?.canManageBilling);
  const canPay = Boolean(data?.onlinePayments && orgSlug && canManage);
  const owing = (data?.accounts ?? []).filter((acct) => acct.totalDueMinor > 0);
  const linkedClassroom = params.classroom
    ? data?.classrooms.find((row) => row.classroomId === params.classroom)
    : undefined;
  const linkedBillIds = (data?.accounts ?? [])
    .filter((acct) => acct.currency === linkedClassroom?.currency)
    .flatMap((acct) => acct.openItems)
    .filter((item) => linkedClassroom?.openDocumentIds?.includes(item.id))
    .map((item) => item.id);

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
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={
          <RefreshControl
            refreshing={summary.isRefetching}
            onRefresh={() => void refresh()}
          />
        }
      >
        <ExperimentalBillingNotice audience="family" />
        {(families.isPending || summary.isPending) &&
          Boolean(familyId || families.isPending) && <BillingSkeleton />}
        {!families.isPending && familyList.length === 0 && (
          <View style={s.card}>
            <Text style={s.body}>Billing appears here once you book a class.</Text>
          </View>
        )}
        {familyList.length > 1 && (
          <View style={s.chips}>
            {familyList.map((family) => (
              <ChoicePill
                key={family.familyId}
                label={family.displayName ?? 'Family'}
                selected={family.familyId === familyId}
                onPress={() => setSelectedFamilyId(family.familyId)}
                s={s}
              />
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
        {/* Only what still needs the family's answer; empty most of the time. */}
        {orgId && familyId && selectedFamily?.canManageBilling ? (
          <FamilyClassOffers
            key={`class-offers:${familyId}`}
            orgId={orgId}
            familyId={familyId}
            openBooking={(holdId) =>
              router.push({ pathname: '/(app)/billing/book', params: { hold: holdId } })
            }
            s={s}
          />
        ) : null}
        {orgId && familyId && orgSlug && selectedFamily?.canManageBilling ? (
          <FamilyLessonProposals
            key={`proposals:${familyId}`}
            orgId={orgId}
            familyId={familyId}
            returnPath={webReturnPath(orgSlug, 'billing')}
            pay={async (start) => reportCheckout(await openCheckout(orgId, start))}
            refreshBilling={refresh}
            s={s}
          />
        ) : null}
        {orgId && familyId && canManage
          ? data?.classrooms.map((classroom) =>
              classroom.enrollmentId ? (
                <IntroductoryGuarantee
                  key={`guarantee:${familyId}:${classroom.enrollmentId}`}
                  orgId={orgId}
                  familyId={familyId}
                  enrollmentId={classroom.enrollmentId}
                  refreshBilling={summary.refetch}
                  title={classTitle(classroom)}
                  s={s}
                />
              ) : null,
            )
          : null}
        {linkedClassroom ? (
          <View
            testID={`billing-classroom-${linkedClassroom.enrollmentId}`}
            style={[s.card, { borderWidth: 1.5, borderColor: colors.primary }]}
          >
            <Text style={s.title}>{classTitle(linkedClassroom)}</Text>
            <Text style={s.muted}>
              {classroomCostLine(linkedClassroom)}
              {linkedClassroom.status === 'paused' ? ' · Paused' : ''}
            </Text>
            {linkedBillIds.length > 0 && canPay ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => void pay(linkedClassroom.currency, linkedBillIds)}
                style={[s.secondaryButton, busy && s.disabled]}
              >
                <Text style={s.secondaryButtonText}>Pay for this classroom</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
        {data && owing.length === 0 ? <PaidUpCard s={s} /> : null}
        {owing.map((acct) => (
          <BillingStatusCard
            key={`${familyId}:${acct.currency}`}
            account={acct}
            onlinePayments={Boolean(data?.onlinePayments)}
            canPay={canPay}
            busy={busy}
            noticeItemIds={linkedItems}
            cardOptions={cardOptions(acct, false)}
            onPay={(itemIds) =>
              void pay(acct.currency, itemIds, acceptedFor(acct, false))
            }
            s={s}
          />
        ))}
        {data?.accounts.map((acct) => (
          <React.Fragment key={`${familyId}:${acct.currency}`}>
            <LessonCreditCard
              account={acct}
              classrooms={data.classrooms.filter(
                (classroom) => classroom.currency === acct.currency,
              )}
              canAdd={canPay}
              busy={busy}
              bonus={data.offers?.topUpBonus}
              cardOptions={cardOptions(acct, true)}
              onAddCredit={(amountMinor) =>
                void addCredit(acct.currency, amountMinor, acceptedFor(acct, true))
              }
              onRequestRefund={orgSlug && canManage ? openWebBilling : undefined}
              s={s}
            />
            {canPay ? (
              <AutomaticPaymentsCard
                account={acct}
                busy={busy}
                onSaveCard={() => void saveCard(acct.currency)}
                onRemoveCard={(methodId) => void removeCard(methodId)}
                onAutopay={(enabled) => void saveAutopay(acct.currency, enabled)}
                onAutoReload={(input) => void saveAutoReload(input)}
                s={s}
              />
            ) : null}
          </React.Fragment>
        ))}
        <MonthlyOffersCard offers={data?.offers} s={s} />
        {orgId && familyId && selectedFamily?.canManageBilling ? (
          <FamilyCurrencyCard
            key={`currency:${familyId}`}
            orgId={orgId}
            familyId={familyId}
            onChanged={refresh}
            s={s}
          />
        ) : null}
        {data && familyId ? (
          <BillingHistoryCard
            key={`history:${familyId}`}
            orgId={orgId}
            familyId={familyId}
            accounts={data.accounts}
            canManage={canManage}
            s={s}
          />
        ) : null}
        {orgSlug && selectedFamily?.canManageBilling && (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={openWebBilling}
            style={s.secondaryButton}
          >
            <Text style={s.secondaryButtonText}>Refunds and statements on the web</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
