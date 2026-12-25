'use client';

import * as React from 'react';
import {
  CurrencyEstimateNote,
  MoneyEstimate,
} from '@iconicedu/web/components/billing/currency-estimate';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarClock, PiggyBank, Receipt } from 'lucide-react';
import {
  AUTOPAY_CONSENT_TEXT,
  LESSON_CREDIT_EXPLAINER,
  LESSON_CREDIT_SAFETY_COPY,
  type FamilyBillingAccountVM,
  type FamilyBillingSummaryVM,
  type FamilyPaymentSelection,
  type FamilyRefundRequestVM,
  type LessonTallyVM,
  type MyBillingFamilyVM,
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
  Input,
  Label,
  Loader2,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from '@iconicedu/ui-web';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  PendingCheckoutDialog,
  useCheckout,
} from '@iconicedu/web/components/payments/use-checkout';
import { FamilyBillingSkeleton } from './billing-skeleton';
import { CreditHistoryCard } from './credit-history-card';
import { AutomaticPaymentsCard } from './automatic-payments-card';
import { CardFeeNote } from './card-fee-note';
import { FamilyCurrencyCard } from './family-currency-card';
import { AddCreditCard } from './family-credit-cards';
import { MonthlyOffersCard } from './family-offers-card';
import { FamilyStatementCard } from './family-statement-card';
import { FamilyUpcomingLessons } from './family-upcoming-lessons';
import { FamilyClassOffers } from './family-class-offers';
import { FamilyLessonProposals } from './family-lesson-proposals';
import { LessonTimeZoneProvider } from '@iconicedu/web/components/lessons/lesson-timezone';
import { LessonTallyCard } from '@iconicedu/web/components/lessons/lesson-tally-card';
import { lessonTallyApi } from '@iconicedu/web/lib/api/lesson-tally';
import { IntroductoryGuarantee } from './introductory-guarantee';
import {
  DOCUMENT_KIND_LABELS,
  PAYMENT_ORIGIN_LABELS,
  PAYMENT_STATUS_LABELS,
  REFUND_STATUS_LABELS,
  familyBillingApi,
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { classroomCostLine } from '@iconicedu/web/lib/billing/classroom-cost';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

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
  /** ADR-035 phase 3: `enable-family-currencies` is on, so the family can choose its currency. */
  familyCurrencies?: boolean;
  /** Lesson counts. Replaceable in tests. */
  loadTally?: (period: { from: string; to: string }) => Promise<LessonTallyVM>;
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

function formatDate(date: string) {
  return new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * The family Billing screen (TASK-022, REQ-011): what is due now, credit on
 * hand and the next payment date at the top, then automatic payments and the
 * saved card; Pay all due with a breakdown; each classroom; history and refunds
 * of unused credit. Every amount comes from the API.
 */
export function FamilyBillingScreen({
  orgId,
  orgSlug,
  timezone = null,
  api: injectedApi,
  navigate = (url) => window.location.assign(url),
  loadTally: injectedTally,
  familyCurrencies = false,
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
  const loadTally = React.useMemo(
    () =>
      injectedTally ??
      ((period: { from: string; to: string }) =>
        lessonTallyApi.read(
          createApiClient(createSupabaseBrowserClient()),
          orgId,
          period,
        )),
    [injectedTally, orgId],
  );
  const billingPath = `/${orgSlug}/billing`;
  const [state, setState] = React.useState<LoadState>({ kind: 'loading' });
  const [busy, setBusy] = React.useState<string | null>(null);
  const checkout = useCheckout(navigate);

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
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">
          There is nothing to bill yet. Booked classes and their payments will show here.
        </CardContent>
      </Card>
    );
  if (state.kind === 'managed_elsewhere')
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">
          Billing is managed by another guardian in your family.
        </CardContent>
      </Card>
    );
  if (state.kind === 'error')
    return (
      <Card>
        <CardContent className="flex items-center justify-between gap-4 py-6 text-sm">
          <span className="text-destructive">{state.message}</span>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );

  const { summary, familyId, refunds, families } = state;
  const manageable = families.filter((family) => family.canManageBilling);
  const upcoming = summary.classrooms.length ? (
    <LessonTimeZoneProvider key={familyId} timeZone={timezone}>
      {/* ADR-032 §7: a new class a tutor offered, for a brother or sister. */}
      <FamilyClassOffers
        api={api}
        familyId={familyId}
        openBooking={(holdId) =>
          navigate(`/${orgSlug}/book?hold=${encodeURIComponent(holdId)}`)
        }
      />
      {/* ADR-032: the tutor's proposed extra lessons, above the lessons they'd join. */}
      <FamilyLessonProposals
        api={api}
        familyId={familyId}
        returnPath={billingPath}
        pay={(result, hosted) =>
          checkout.open(result.checkout, {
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
      <FamilyUpcomingLessons
        api={api}
        familyId={familyId}
        classrooms={summary.classrooms.filter(
          (classroom) => classroom.status === 'active',
        )}
        calendarHref={`/${orgSlug}/class-schedule`}
        refreshBilling={() => load(familyId)}
      />
    </LessonTimeZoneProvider>
  ) : null;

  // The API settled a payment made on our own page (ADR-030).
  const paid = () => {
    toast.success('Payment received.');
    void load(familyId);
  };

  const pay = (account: FamilyBillingAccountVM, selection: FamilyPaymentSelection) =>
    run(
      `pay:${'payAll' in selection ? 'all' : selection.itemIds.join(',')}`,
      async () => {
        const quote = await api.quote(familyId, account.currency, selection);
        const request = {
          currency: account.currency,
          selection,
          quoteVersion: quote.quoteVersion,
          returnPath: billingPath,
        };
        checkout.open(await api.pay(familyId, { ...request, ui: 'in_page' }), {
          purpose: 'payment',
          title: 'Pay',
          submitLabel: 'Pay now',
          hosted: () => api.pay(familyId, { ...request, ui: 'hosted' }),
          onSettled: paid,
        });
      },
    );

  return (
    <div className="flex flex-col gap-6">
      <PendingCheckoutDialog
        pending={checkout.pending}
        close={() => {
          checkout.close();
          void load(familyId);
        }}
        navigate={navigate}
        readState={api.checkoutState}
      />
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

      {summary.accounts.length === 0 ? (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            Nothing is due. Payments for booked classes will show here.
          </CardContent>
        </Card>
      ) : null}

      {families.some(
        (family) => family.familyId === familyId && family.canManageBilling,
      ) &&
        summary.classrooms.map((classroom) => (
          <IntroductoryGuarantee
            key={`guarantee:${familyId}:${classroom.enrollmentId}`}
            api={api}
            familyId={familyId}
            enrollmentId={classroom.enrollmentId}
            title={classroom.classroomTitle ?? 'Classroom'}
            refreshBilling={() => load(familyId)}
          />
        ))}
      {familyCurrencies &&
      families.some(
        (family) => family.familyId === familyId && family.canManageBilling,
      ) ? (
        <FamilyCurrencyCard
          key={`currency:${familyId}`}
          api={api}
          familyId={familyId}
          onChanged={() => void load(familyId)}
        />
      ) : null}
      <MonthlyOffersCard offers={summary.offers} />
      {summary.accounts.length === 0 ? upcoming : null}
      {summary.accounts.map((account, index) => (
        <AccountSection
          key={account.currency}
          upcoming={index === 0 ? upcoming : null}
          account={account}
          summary={summary}
          refunds={refunds.filter((refund) => refund.currency === account.currency)}
          busy={busy}
          preselectedItemIds={linkedItems}
          highlightClassroomId={linkedClassroom}
          onPay={(selection) => pay(account, selection)}
          onSaveCard={() =>
            run('card', async () => {
              const request = { currency: account.currency, returnPath: billingPath };
              checkout.open(await api.saveCard(familyId, { ...request, ui: 'in_page' }), {
                purpose: 'card',
                title: 'Save a card',
                submitLabel: 'Save card',
                hosted: () => api.saveCard(familyId, { ...request, ui: 'hosted' }),
                onSettled: () => {
                  toast.success('Card saved. You can now turn on automatic payments.');
                  void load(familyId);
                },
              });
            })
          }
          onAutopay={(enabled) =>
            run(
              'autopay',
              async () => {
                const next = await api.setAutopay(familyId, {
                  currency: account.currency,
                  enabled,
                  consentText: enabled ? AUTOPAY_CONSENT_TEXT : undefined,
                });
                setState({ ...state, summary: next });
              },
              enabled ? 'Autopay is on' : 'Autopay is off',
            )
          }
          onAddCredit={(amountMinor) =>
            run('credit', async () => {
              const request = {
                currency: account.currency,
                amountMinor,
                returnPath: billingPath,
              };
              checkout.open(
                await api.addCredit(familyId, { ...request, ui: 'in_page' }),
                {
                  purpose: 'payment',
                  title: 'Add credit',
                  submitLabel: 'Add credit',
                  hosted: () => api.addCredit(familyId, { ...request, ui: 'hosted' }),
                  onSettled: paid,
                },
              );
            })
          }
          onAutoReload={(input) =>
            run(
              'auto-reload',
              async () => {
                const next = await api.setAutoReload(familyId, input);
                setState({ ...state, summary: next });
              },
              input.enabled ? 'Auto-reload is on' : 'Auto-reload is off',
            )
          }
          onRemoveCard={(methodId) =>
            run(
              'remove-card',
              async () => {
                const next = await api.removeCard(familyId, methodId);
                setState({ ...state, summary: next });
              },
              'Card removed',
            )
          }
          onRefund={(amountMinor, reason) =>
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
            )
          }
        />
      ))}
      {summary.classrooms.length ? (
        <LessonTimeZoneProvider timeZone={timezone}>
          <LessonTallyCard
            title="Lessons"
            description="Each classroom this month. Select a number to see its lessons."
            load={loadTally}
            include={(classroom) =>
              classroom.role === 'family' && classroom.familyId === familyId
            }
          />
        </LessonTimeZoneProvider>
      ) : null}
      {summary.accounts.map((account) => (
        <FamilyStatementCard
          key={`statement-${account.currency}`}
          load={api.statement}
          download={api.statementPdf}
          familyId={familyId}
          currency={account.currency}
        />
      ))}
      {summary.accounts.map((account) => (
        <CreditHistoryCard
          key={`credit-history-${account.currency}`}
          load={api.creditHistory}
          familyId={familyId}
          currency={account.currency}
        />
      ))}
    </div>
  );
}

function AccountSection({
  upcoming,
  account,
  summary,
  refunds,
  busy,
  preselectedItemIds = [],
  highlightClassroomId = null,
  onPay,
  onSaveCard,
  onAutopay,
  onAddCredit,
  onAutoReload,
  onRemoveCard,
  onRefund,
}: {
  /** The family's upcoming lessons, at the top of the first account. */
  upcoming?: React.ReactNode;
  account: FamilyBillingAccountVM;
  summary: FamilyBillingSummaryVM;
  refunds: FamilyRefundRequestVM[];
  busy: string | null;
  preselectedItemIds?: string[];
  highlightClassroomId?: string | null;
  onPay: (selection: FamilyPaymentSelection) => void;
  onSaveCard: () => void;
  onAutopay: (enabled: boolean) => void;
  onAddCredit: (amountMinor: number) => void;
  onAutoReload: (input: SetAutoReloadPayload) => void;
  onRemoveCard: (methodId: string) => void;
  onRefund: (amountMinor: number, reason: string) => void;
}) {
  const money = (minor: number) => formatMinor(minor, account.currency);
  // ADR-035: present only while the academy passes a card fee on.
  const cardFee = summary.cardFees?.[account.currency] ?? null;
  const preselected = account.openItems.filter((item) =>
    preselectedItemIds.includes(item.id),
  );
  const preselectedMinor = preselected.reduce(
    (total, item) => total + item.outstandingMinor,
    0,
  );
  const [showBreakdown, setShowBreakdown] = React.useState(preselected.length > 0);
  const [refundAmount, setRefundAmount] = React.useState('');
  const [refundReason, setRefundReason] = React.useState('');
  const nextDue = account.openItems[0]?.dueDate ?? null;
  const classrooms = summary.classrooms.filter(
    (classroom) => classroom.currency === account.currency,
  );
  const currentLessonPrices = classrooms
    .filter(
      (classroom) =>
        classroom.status === 'active' && classroom.paymentOption === 'lesson_credit',
    )
    .map((classroom) => classroom.lessonPriceMinor ?? 0)
    .filter((price) => price > 0);
  const averageLessonMinor = currentLessonPrices.length
    ? currentLessonPrices.reduce((total, price) => total + price, 0) /
      currentLessonPrices.length
    : 0;
  const availableLessonEstimate = averageLessonMinor
    ? Math.floor(
        (account.availableCreditMinor + account.promoCreditMinor) / averageLessonMinor,
      )
    : null;
  const learners = [
    ...new Set(classrooms.map((classroom) => classroom.learnerName ?? '')),
  ];
  const refundMinor = parseMajorToMinor(refundAmount, account.currency);

  return (
    <section
      className="flex flex-col gap-4"
      aria-label={`Billing in ${account.currency}`}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader>
            <TileLabel icon={Receipt} tone="bg-accent-peach text-accent-peach-foreground">
              Due now
            </TileLabel>
            <CardTitle className="text-2xl">{money(account.totalDueMinor)}</CardTitle>
            <MoneyEstimate
              amountMinor={account.totalDueMinor}
              currency={account.currency}
            />
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <TileLabel icon={PiggyBank} tone="bg-accent-lime text-accent-lime-foreground">
              Credit available
            </TileLabel>
            <CardTitle className="text-2xl">
              {money(account.availableCreditMinor + account.promoCreditMinor)}
            </CardTitle>
            <MoneyEstimate
              amountMinor={account.availableCreditMinor + account.promoCreditMinor}
              currency={account.currency}
            />
            {account.reservedCreditMinor > 0 ? (
              <p className="text-xs text-muted-foreground">
                {money(account.reservedCreditMinor)} set aside for booked lessons
              </p>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-1 text-xs text-muted-foreground">
            {availableLessonEstimate !== null ? (
              <p>
                About {availableLessonEstimate} lesson
                {availableLessonEstimate === 1 ? '' : 's'} at your current average
                scheduled rate. Actual lesson prices may differ.
              </p>
            ) : null}
            <p>
              Paid credit: {money(account.availableCreditMinor)} · refundable while unused
              and available
            </p>
            {account.promoCreditMinor > 0 ? (
              <p>
                Promotional credit: {money(account.promoCreditMinor)} · not refundable
              </p>
            ) : null}
            <p>{LESSON_CREDIT_SAFETY_COPY.available}</p>
            <p>{LESSON_CREDIT_SAFETY_COPY.neverExpires}</p>
            {account.availableCreditMinor > 0 ? (
              <p>
                {/* Moves focus to the refund form further down this page. */}
                <a
                  href={`#refund-${account.currency}`}
                  className="font-medium text-primary underline underline-offset-4"
                >
                  Request a refund
                </a>
              </p>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <TileLabel
              icon={CalendarClock}
              tone="bg-accent-periwinkle text-accent-periwinkle-foreground"
            >
              Next payment date
            </TileLabel>
            <CardTitle className="text-2xl">
              {nextDue ? formatDate(nextDue) : '—'}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>
      <CurrencyEstimateNote currency={account.currency} />

      {summary.onlinePayments ? (
        <AutomaticPaymentsCard
          account={account}
          busy={busy}
          onSaveCard={onSaveCard}
          onRemoveCard={onRemoveCard}
          onAutopay={onAutopay}
          onAutoReload={onAutoReload}
          cardFee={cardFee}
        />
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {upcoming}
          {account.openItems.length ? (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-4">
                <div>
                  <CardTitle>What is due</CardTitle>
                  <CardDescription>
                    Amounts owed for lessons already taken are paid first.
                  </CardDescription>
                  {summary.onlinePayments ? (
                    <CardFeeNote
                      policy={cardFee}
                      amountMinor={account.totalDueMinor}
                      what="Paying all due by card"
                    />
                  ) : null}
                </div>
                {summary.onlinePayments ? (
                  <Button
                    onClick={() => onPay({ payAll: true })}
                    disabled={busy !== null}
                  >
                    {busy === 'pay:all' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : null}
                    Pay all due · {money(account.totalDueMinor)}
                  </Button>
                ) : null}
              </CardHeader>
              {summary.onlinePayments &&
              preselected.length > 0 &&
              preselected.length < account.openItems.length ? (
                <CardContent className="pb-0">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => onPay({ itemIds: preselected.map((item) => item.id) })}
                  >
                    Pay the items from your notice · {money(preselectedMinor)}
                  </Button>
                </CardContent>
              ) : null}
              <CardContent className="flex flex-col gap-2">
                <Button
                  variant="link"
                  className="self-start px-0"
                  aria-expanded={showBreakdown}
                  onClick={() => setShowBreakdown((open) => !open)}
                >
                  {showBreakdown ? 'Hide breakdown' : 'Show breakdown'}
                </Button>
                {showBreakdown ? (
                  <ul className="flex flex-col divide-y rounded-md border">
                    {account.openItems.map((item) => (
                      <li
                        key={item.id}
                        data-preselected={
                          preselectedItemIds.includes(item.id) || undefined
                        }
                        className={`flex items-center justify-between gap-4 px-3 py-2 text-sm ${
                          preselectedItemIds.includes(item.id) ? 'bg-muted' : ''
                        }`}
                      >
                        <div>
                          <p className="font-medium">{item.description}</p>
                          <p className="text-xs text-muted-foreground">
                            Due {formatDate(item.dueDate)}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span>{money(item.outstandingMinor)}</span>
                          {summary.onlinePayments && item.kind === 'document' ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy !== null}
                              onClick={() => onPay({ itemIds: [item.id] })}
                            >
                              Pay
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {!summary.onlinePayments ? (
                  <p className="text-sm text-muted-foreground">
                    Your organization takes payment directly. Contact them to pay.
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {learners.map((learner) => (
            <Card key={learner || 'learner'}>
              <CardHeader>
                <CardTitle>{learner || 'Classes'}</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                {classrooms
                  .filter((classroom) => (classroom.learnerName ?? '') === learner)
                  .map((classroom) => (
                    <ClassroomCard
                      key={classroom.enrollmentId}
                      classroom={classroom}
                      highlighted={
                        Boolean(highlightClassroomId) &&
                        classroom.classroomId === highlightClassroomId
                      }
                      openItemIds={account.openItems
                        .filter((item) => classroom.openDocumentIds?.includes(item.id))
                        .map((item) => item.id)}
                      canPay={summary.onlinePayments && busy === null}
                      onPay={onPay}
                    />
                  ))}
              </CardContent>
            </Card>
          ))}

          <Card>
            <CardHeader>
              <CardTitle>History</CardTitle>
            </CardHeader>
            <CardContent>
              <Tabs defaultValue="documents">
                <TabsList>
                  <TabsTrigger value="documents">Bills and top-ups</TabsTrigger>
                  <TabsTrigger value="payments">Payments</TabsTrigger>
                  <TabsTrigger value="refunds">Refunds</TabsTrigger>
                </TabsList>
                <TabsContent value="documents">
                  <HistoryList
                    empty="No bills or top-ups yet."
                    rows={account.documents.map((document) => ({
                      id: document.id,
                      title: `${DOCUMENT_KIND_LABELS[document.kind]} #${document.number ?? '—'}`,
                      detail: document.dueDate
                        ? `Due ${formatDate(document.dueDate)}`
                        : '',
                      amount: money(
                        document.kind === 'credit_note'
                          ? -document.subtotalMinor
                          : document.totalDueMinor,
                      ),
                      status: document.status === 'issued' ? 'Open' : document.status,
                    }))}
                  />
                </TabsContent>
                <TabsContent value="payments">
                  <HistoryList
                    empty="No payments yet."
                    rows={account.payments.map((payment) => ({
                      id: payment.id,
                      title: PAYMENT_ORIGIN_LABELS[payment.origin] ?? 'Payment',
                      detail: formatDate(payment.paidAt ?? payment.createdAt),
                      amount: money(payment.amountMinor),
                      status: PAYMENT_STATUS_LABELS[payment.status],
                    }))}
                  />
                </TabsContent>
                <TabsContent value="refunds">
                  <HistoryList
                    empty="No refunds."
                    rows={refunds.map((refund) => ({
                      id: refund.id,
                      title: 'Refund of unused credit',
                      detail: formatDate(refund.createdAt),
                      amount: money(refund.amountMinor),
                      status: REFUND_STATUS_LABELS[refund.status],
                    }))}
                  />
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>
        <aside className="flex flex-col gap-6" aria-label="Credit and payment">
          {summary.onlinePayments && account.creditLimits ? (
            <AddCreditCard
              account={account}
              busy={busy}
              onAddCredit={onAddCredit}
              bonus={summary.offers?.topUpBonus}
              cardFee={cardFee}
            />
          ) : null}

          {classrooms.some((classroom) => classroom.paymentOption === 'lesson_credit') ? (
            <Card>
              <CardHeader>
                <CardTitle>{LESSON_CREDIT_EXPLAINER.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {LESSON_CREDIT_EXPLAINER.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}

          {account.availableCreditMinor > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Request a refund of unused credit</CardTitle>
                <CardDescription>
                  Up to {money(account.availableCreditMinor)} of paid credit can be
                  refunded.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`refund-${account.currency}`}>Amount</Label>
                  <Input
                    id={`refund-${account.currency}`}
                    inputMode="decimal"
                    value={refundAmount}
                    onChange={(event) => setRefundAmount(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`refund-reason-${account.currency}`}>
                    Reason (optional)
                  </Label>
                  <Textarea
                    id={`refund-reason-${account.currency}`}
                    maxLength={1000}
                    value={refundReason}
                    onChange={(event) => setRefundReason(event.target.value)}
                  />
                </div>
                <Button
                  variant="outline"
                  className="self-start"
                  disabled={
                    busy !== null ||
                    !refundMinor ||
                    refundMinor > account.availableCreditMinor
                  }
                  onClick={() => {
                    onRefund(refundMinor!, refundReason.trim());
                    setRefundAmount('');
                    setRefundReason('');
                  }}
                >
                  Request refund
                </Button>
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>
    </section>
  );
}

/** A summary tile's label, with an icon in one of the accent tones. */
function TileLabel({
  icon: Icon,
  tone,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone: string;
  children: React.ReactNode;
}) {
  return (
    <CardDescription className="flex items-center gap-2">
      <span className={`flex size-7 items-center justify-center rounded-full ${tone}`}>
        <Icon className="size-3.5" />
      </span>
      {children}
    </CardDescription>
  );
}

/** One classroom on Billing, with what it costs (TASK-022). */
function ClassroomCard({
  classroom,
  highlighted,
  openItemIds,
  canPay,
  onPay,
}: {
  classroom: FamilyBillingSummaryVM['classrooms'][number];
  highlighted: boolean;
  openItemIds: string[];
  canPay: boolean;
  onPay: (selection: FamilyPaymentSelection) => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView?.({ block: 'center' });
  }, [highlighted]);
  return (
    <div
      ref={ref}
      aria-current={highlighted ? 'true' : undefined}
      className={`rounded-md border p-3 text-sm ${highlighted ? 'ring-2 ring-primary' : ''}`}
    >
      <p className="font-medium">{classroom.classroomTitle ?? 'Classroom'}</p>
      <p className="text-xs text-muted-foreground">
        {classroom.paymentOption === 'lesson_credit'
          ? 'Lesson credit: paid before each month'
          : 'Pay after lessons: billed monthly'}
        {classroom.status === 'paused' ? ' · Paused' : ''}
      </p>
      <p className="text-xs text-muted-foreground">{classroomCostLine(classroom)}</p>
      {canPay && openItemIds.length ? (
        <Button
          size="sm"
          variant="outline"
          className="mt-2"
          onClick={() => onPay({ itemIds: openItemIds })}
        >
          Pay for this classroom
        </Button>
      ) : null}
    </div>
  );
}

function HistoryList({
  rows,
  empty,
}: {
  rows: Array<{
    id: string;
    title: string;
    detail: string;
    amount: string;
    status: string;
  }>;
  empty: string;
}) {
  if (!rows.length) return <p className="py-3 text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y">
      {rows.map((row) => (
        <li key={row.id} className="flex items-center justify-between gap-4 py-2 text-sm">
          <div>
            <p className="font-medium">{row.title}</p>
            {row.detail ? (
              <p className="text-xs text-muted-foreground">{row.detail}</p>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            <span>{row.amount}</span>
            <Badge variant="secondary" className="capitalize">
              {row.status}
            </Badge>
          </div>
        </li>
      ))}
    </ul>
  );
}
