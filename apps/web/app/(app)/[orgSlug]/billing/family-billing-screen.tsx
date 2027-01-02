'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AUTOPAY_CONSENT_TEXT,
  billingCardOffer,
  CHECKOUT_CARD_DEFAULTS,
  checkoutCardPayload,
  type CheckoutCardChoices,
  type FamilyBillingAccountVM,
  type FamilyBillingSummaryVM,
  type FamilyPaymentSelection,
  type FamilyRefundRequestVM,
  type MyBillingFamilyVM,
  type SetAutoReloadPayload,
} from '@iconicedu/shared-types';
import { Button, toast } from '@iconicedu/ui-web';
import { currencyDisplayName } from '@iconicedu/utils';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { CheckoutCardOptions } from '@iconicedu/web/components/payments/checkout-card-options';
import { InlineCheckout } from '@iconicedu/web/components/payments/inline-checkout';
import { useCheckout } from '@iconicedu/web/components/payments/use-checkout';
import { LessonTimeZoneProvider } from '@iconicedu/web/components/lessons/lesson-timezone';
import {
  familyBillingApi,
  formatMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { AutomaticPaymentsCard } from './automatic-payments-card';
import { BillingHistoryCard } from './billing-history-card';
import { FamilyBillingSkeleton } from './billing-skeleton';
import { BillingStatusCard, PaidUpCard } from './billing-status-card';
import { BILLING_SECTION } from './billing-ui';
import { FamilyClassOffers } from './family-class-offers';
import { FamilyCurrencyCard } from './family-currency-card';
import { FamilyLessonProposals } from './family-lesson-proposals';
import { MonthlyOffersCard } from './family-offers-card';
import { IntroductoryGuarantee } from './introductory-guarantee';
import { LessonCreditCard } from './lesson-credit-card';
import { LinkedClassroomCard } from './linked-classroom-card';

type FamilyBillingApi = ReturnType<typeof familyBillingApi>;

type FamilyBillingScreenProps = {
  orgId: string;
  orgSlug: string;
  /** The viewer's display timezone, for lesson times. */
  timezone?: string | null;
  /** Replaceable in tests. */
  api?: FamilyBillingApi;
  /** Leaves the app for Stripe. Replaceable in tests. */
  navigate?: (url: string) => void;
};

type LoadState =
  | { kind: 'loading' }
  | { kind: 'no_family' }
  | { kind: 'managed_elsewhere'; families: MyBillingFamilyVM[] }
  | {
      kind: 'ready';
      families: MyBillingFamilyVM[];
      familyId: string;
      summary: FamilyBillingSummaryVM;
      refunds: FamilyRefundRequestVM[];
    }
  | { kind: 'unavailable' }
  | { kind: 'error'; message: string };

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** One quiet message in place of the page. */
function Message({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[80rem]">
      <div className={`${BILLING_SECTION} text-sm text-muted-foreground`}>{children}</div>
    </div>
  );
}

/**
 * The family Billing screen (TASK-022, REQ-011, ADR-041), in the order a parent asks:
 * is there anything to pay, how much credit is there, how does paying work. What is
 * looked up now and then is under History. Lessons are changed in their classroom, not
 * here. Every amount comes from the API.
 */
export function FamilyBillingScreen({
  orgId,
  orgSlug,
  timezone = null,
  api: injectedApi,
  navigate = (url) => window.location.assign(url),
}: FamilyBillingScreenProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returned = searchParams.get('payment') ?? searchParams.get('card');
  // TASK-025 and TASK-022: a notice or a classroom opens Billing on a family,
  // with its open items preselected or one classroom highlighted.
  const linkedFamily = searchParams.get('family') ?? undefined;
  const linkedItems = React.useMemo(
    () => (searchParams.get('items') ?? '').split(',').filter(Boolean),
    [searchParams],
  );
  const linkedClassroom = searchParams.get('classroom');
  const api = React.useMemo(
    () =>
      injectedApi ??
      familyBillingApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [injectedApi, orgId],
  );
  const billingPath = `/${orgSlug}/billing`;
  const [state, setState] = React.useState<LoadState>({ kind: 'loading' });
  const [running, setBusy] = React.useState<string | null>(null);
  // Stripe has a payment made here and the API has not settled it yet.
  const [confirming, setConfirming] = React.useState(false);
  const busy = running ?? (confirming ? 'confirming' : null);
  const checkout = useCheckout(navigate);
  // What a payment also sets up; one answer for the whole page, ticked to start with.
  const [cardChoices, setCardChoices] = React.useState(CHECKOUT_CARD_DEFAULTS);

  const load = React.useCallback(
    async (preferredFamilyId?: string) => {
      try {
        const { families } = await api.myFamilies();
        const manageable = families.filter((family) => family.canManageBilling);
        if (!families.length) return setState({ kind: 'no_family' });
        if (!manageable.length) return setState({ kind: 'managed_elsewhere', families });
        const familyId =
          manageable.find((family) => family.familyId === preferredFamilyId)?.familyId ??
          manageable[0]!.familyId;
        const [summary, { refunds }] = await Promise.all([
          api.summary(familyId),
          api.refunds(familyId),
        ]);
        setState({ kind: 'ready', families, familyId, summary, refunds });
      } catch (error) {
        if (error instanceof ApiHttpError && error.status === 404)
          setState({ kind: 'unavailable' });
        else
          setState({
            kind: 'error',
            message: errorMessage(error, 'Could not load billing.'),
          });
      }
    },
    [api],
  );

  React.useEffect(() => {
    if (returned === 'success')
      toast.success('Payment received. It can take a moment to show.');
    else if (returned === 'saved')
      toast.success('Card saved. You can now turn on automatic payments.');
    if (returned) router.replace(billingPath);
    void load(linkedFamily);
    // Runs once per return from Stripe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returned]);

  const run = React.useCallback(
    async (action: string, work: () => Promise<unknown>, success?: string) => {
      setBusy(action);
      try {
        await work();
        if (success) toast.success(success);
      } catch (error) {
        toast.error(errorMessage(error, 'That did not work. Try again.'));
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  if (state.kind === 'loading') return <FamilyBillingSkeleton />;
  if (state.kind === 'unavailable' || state.kind === 'no_family')
    return (
      <Message>
        There is nothing to bill yet. Booked classes and their payments will show here.
      </Message>
    );
  if (state.kind === 'managed_elsewhere')
    return <Message>Billing is managed by another guardian in your family.</Message>;
  if (state.kind === 'error')
    return (
      <Message>
        <div className="flex items-center justify-between gap-4">
          <span className="text-destructive">{state.message}</span>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      </Message>
    );

  const { summary, familyId, refunds, families } = state;
  const manageable = families.filter((family) => family.canManageBilling);

  // The API settled a payment made on our own page (ADR-030).
  const paid = () => {
    toast.success('Payment received.');
    void load(familyId);
  };

  const pay = (
    account: FamilyBillingAccountVM,
    selection: FamilyPaymentSelection,
    // Only from a button beside the terms, so nothing is accepted unseen.
    choices?: CheckoutCardChoices,
  ) =>
    run(
      `pay:${'payAll' in selection ? 'all' : selection.itemIds.join(',')}`,
      async () => {
        const quote = await api.quote(familyId, account.currency, selection);
        const request = {
          currency: account.currency,
          selection,
          quoteVersion: quote.quoteVersion,
          returnPath: billingPath,
          ...(choices
            ? checkoutCardPayload(
                billingCardOffer(account, false),
                choices,
                account.currency,
              )
            : {}),
        };
        checkout.open(await api.pay(familyId, { ...request, ui: 'in_page' }), {
          place: `${account.currency}:due`,
          purpose: 'payment',
          title: 'Payment details',
          submitLabel: `Pay ${formatMinor(quote.totalMinor, account.currency)} now`,
          hosted: () => api.pay(familyId, { ...request, ui: 'hosted' }),
          onSettled: paid,
        });
      },
    );

  const saveCard = (account: FamilyBillingAccountVM) =>
    run('card', async () => {
      const request = { currency: account.currency, returnPath: billingPath };
      checkout.open(await api.saveCard(familyId, { ...request, ui: 'in_page' }), {
        place: `${account.currency}:card`,
        purpose: 'card',
        title: 'Your card',
        submitLabel: 'Save card',
        hosted: () => api.saveCard(familyId, { ...request, ui: 'hosted' }),
        onSettled: () => {
          toast.success('Card saved. You can now turn on automatic payments.');
          void load(familyId);
        },
      });
    });

  /** A setting whose answer is the family's new summary. */
  const change = (
    action: string,
    save: () => Promise<FamilyBillingSummaryVM>,
    success: string,
  ) =>
    run(
      action,
      async () => {
        const next = await save();
        setState({ ...state, summary: next });
      },
      success,
    );

  const setAutopay = (account: FamilyBillingAccountVM, enabled: boolean) =>
    change(
      'autopay',
      () =>
        api.setAutopay(familyId, {
          currency: account.currency,
          enabled,
          consentText: enabled ? AUTOPAY_CONSENT_TEXT : undefined,
        }),
      enabled ? 'Autopay is on' : 'Autopay is off',
    );

  const setAutoReload = (input: SetAutoReloadPayload) =>
    change(
      'auto-reload',
      () => api.setAutoReload(familyId, input),
      input.enabled ? 'Auto-reload is on' : 'Auto-reload is off',
    );

  const removeCard = (methodId: string) =>
    change('remove-card', () => api.removeCard(familyId, methodId), 'Card removed');

  const addCredit = (account: FamilyBillingAccountVM, amountMinor: number) =>
    run('credit', async () => {
      const request = {
        currency: account.currency,
        amountMinor,
        returnPath: billingPath,
        ...checkoutCardPayload(
          billingCardOffer(account, true),
          cardChoices,
          account.currency,
        ),
      };
      checkout.open(await api.addCredit(familyId, { ...request, ui: 'in_page' }), {
        place: `${account.currency}:credit`,
        purpose: 'payment',
        title: 'Payment details',
        submitLabel: `Pay ${formatMinor(amountMinor, account.currency)} now`,
        hosted: () => api.addCredit(familyId, { ...request, ui: 'hosted' }),
        onSettled: paid,
      });
    });

  const requestRefund = (
    account: FamilyBillingAccountVM,
    amountMinor: number,
    reason: string,
  ) =>
    run(
      'refund',
      async () => {
        await api.requestRefund(familyId, {
          currency: account.currency,
          amountMinor,
          reason: reason || undefined,
        });
        await load(familyId);
      },
      'Refund requested',
    );

  const linked = linkedClassroom
    ? summary.classrooms.find((classroom) => classroom.classroomId === linkedClassroom)
    : undefined;

  /** The payment form, in the part of the page that asked for it. */
  const formFor = (place: string) =>
    checkout.pending?.place === place ? (
      <InlineCheckout
        pending={checkout.pending}
        close={() => {
          checkout.close();
          setConfirming(false);
          void load(familyId);
        }}
        navigate={navigate}
        readState={api.checkoutState}
        onConfirming={() => setConfirming(true)}
        onEnded={() => setConfirming(false)}
      />
    ) : null;

  const cardOptions = (account: FamilyBillingAccountVM, forCredit: boolean) => (
    <CheckoutCardOptions
      offer={billingCardOffer(account, forCredit)}
      choices={cardChoices}
      onChange={setCardChoices}
      currency={account.currency}
      disabled={busy !== null}
      paying
    />
  );

  // About the whole family, not one currency's account.
  const familyWide = (
    <>
      <MonthlyOffersCard offers={summary.offers} />
      <FamilyCurrencyCard
        key={`currency:${familyId}`}
        api={api}
        familyId={familyId}
        onChanged={() => void load(familyId)}
      />
    </>
  );

  return (
    <div className="mx-auto flex w-full max-w-[80rem] flex-col gap-4">
      {manageable.length > 1 ? (
        <div
          className="flex w-fit flex-wrap gap-1 rounded-full bg-muted p-1"
          role="group"
          aria-label="Family"
        >
          {manageable.map((family) => (
            <Button
              key={family.familyId}
              size="sm"
              variant={family.familyId === familyId ? 'default' : 'ghost'}
              aria-pressed={family.familyId === familyId}
              className="rounded-full"
              onClick={() => void load(family.familyId)}
            >
              {family.displayName ?? 'Family'}
            </Button>
          ))}
        </div>
      ) : null}

      {/* Only what still needs the family's answer; empty most of the time. */}
      <div className="flex flex-col gap-4 empty:hidden">
        {summary.classrooms.length ? (
          <LessonTimeZoneProvider key={familyId} timeZone={timezone}>
            {/* ADR-032 §7: a new class a tutor offered, for a brother or sister. */}
            <FamilyClassOffers
              api={api}
              familyId={familyId}
              openBooking={(holdId) =>
                navigate(`/${orgSlug}/book?hold=${encodeURIComponent(holdId)}`)
              }
            />
            {/* ADR-032: extra lessons the tutor proposed; accepting is a payment. */}
            <FamilyLessonProposals
              api={api}
              familyId={familyId}
              returnPath={billingPath}
              pay={(result, hosted) =>
                checkout.open(result.checkout, {
                  place: 'offers',
                  purpose: 'payment',
                  title: 'Pay for extra lessons',
                  submitLabel: 'Pay now',
                  hosted: async () => {
                    const again = await hosted();
                    if (again.outcome !== 'payment_required')
                      throw new Error('These lessons are already booked.');
                    return again.checkout;
                  },
                  onSettled: () => {
                    toast.success('Payment received. Your extra lessons are booked.');
                    void load(familyId);
                  },
                })
              }
              refreshBilling={() => load(familyId)}
            />
            {formFor('offers')}
          </LessonTimeZoneProvider>
        ) : null}
        {summary.classrooms.map((classroom) => (
          <IntroductoryGuarantee
            key={`guarantee:${familyId}:${classroom.enrollmentId}`}
            api={api}
            familyId={familyId}
            enrollmentId={classroom.enrollmentId}
            title={classroom.classroomTitle ?? 'Classroom'}
            refreshBilling={() => load(familyId)}
          />
        ))}
      </div>

      {linked ? (
        <LinkedClassroomCard
          classroom={linked}
          account={summary.accounts.find((row) => row.currency === linked.currency)}
          orgSlug={orgSlug}
          canPay={summary.onlinePayments && busy === null}
          onPay={pay}
        />
      ) : null}

      {summary.accounts.length === 0 ? <PaidUpCard /> : null}

      {summary.accounts.map((account, index) => (
        <section
          key={account.currency}
          className="flex flex-col gap-4"
          aria-label={`Billing in ${account.currency}`}
        >
          {summary.accounts.length > 1 ? (
            <h2 className="px-1 text-sm font-medium text-muted-foreground">
              In {currencyDisplayName(account.currency)} ({account.currency})
            </h2>
          ) : null}
          <BillingStatusCard
            account={account}
            onlinePayments={summary.onlinePayments}
            busy={busy}
            preselectedItemIds={linkedItems}
            payment={formFor(`${account.currency}:due`)}
            cardOptions={cardOptions(account, false)}
            onPay={(selection) => pay(account, selection, cardChoices)}
          />
          <div className="grid items-start gap-4 lg:grid-cols-[13fr_7fr]">
            <div className="flex min-w-0 flex-col gap-4">
              <LessonCreditCard
                account={account}
                classrooms={summary.classrooms.filter(
                  (classroom) => classroom.currency === account.currency,
                )}
                onlinePayments={summary.onlinePayments}
                busy={busy}
                bonus={summary.offers?.topUpBonus}
                payment={formFor(`${account.currency}:credit`)}
                cardOptions={cardOptions(account, true)}
                onAddCredit={(amountMinor) => addCredit(account, amountMinor)}
                onRefund={(amountMinor, reason) =>
                  requestRefund(account, amountMinor, reason)
                }
              />
              <BillingHistoryCard
                api={api}
                familyId={familyId}
                account={account}
                refunds={refunds.filter((refund) => refund.currency === account.currency)}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-4 empty:hidden">
              {summary.onlinePayments ? (
                <AutomaticPaymentsCard
                  account={account}
                  busy={busy}
                  cardForm={formFor(`${account.currency}:card`)}
                  onSaveCard={() => saveCard(account)}
                  onRemoveCard={removeCard}
                  onAutopay={(enabled) => setAutopay(account, enabled)}
                  onAutoReload={setAutoReload}
                />
              ) : null}
              {index === 0 ? familyWide : null}
            </div>
          </div>
        </section>
      ))}
      {summary.accounts.length === 0 ? familyWide : null}
    </div>
  );
}
