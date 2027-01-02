'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { payRequestSummary, rateStartMessage } from '@iconicedu/shared-types';
import type {
  PriceTableClassVM,
  TutorClassroomRateVM,
  TutorPayRequestVM,
  TutorPricingWithBoundsVM,
  TutorSubjectRateVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { currencyOptions } from '@iconicedu/utils';
import {
  AdminField,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  tutorRatesAdminApi,
  type TutorRatesAdminApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import {
  ActionStatus,
  useStaffAction,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { BookOpen, Coins, HandCoins, Pencil, School } from 'lucide-react';
import { PriceTableSection } from '@iconicedu/web/app/(app)/[orgSlug]/admin/price-table-section';
import { RateNotice, RateSection } from '@iconicedu/web/components/rates/rate-list';

function today() {
  return new Date().toISOString().slice(0, 10);
}

function BookingTermsRow({
  subject,
  currency,
  canEdit,
  busy,
  editing,
  onToggle,
  onSubmit,
}: {
  subject: TutorSubjectRateVM;
  currency: string;
  canEdit: boolean;
  busy: boolean;
  editing: boolean;
  onToggle: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const configuredTerms = subject.bookingTerms;
  const terms = configuredTerms ?? {
    paymentOption: 'lesson_credit' as const,
    introductoryOffer: 'none' as const,
    effectiveFrom: today(),
    inherited: true,
  };
  const formId = `booking-terms-form-${subject.subjectId}`;
  const source = !configuredTerms
    ? 'No academy terms'
    : terms.inherited
      ? 'Academy default'
      : "Tutor's terms";
  const payment =
    terms.paymentOption === 'pay_after' ? 'Postpaid monthly' : 'Prepaid credit';
  const introductory =
    terms.introductoryOffer === 'first_recurring_lesson_free'
      ? 'First lesson free'
      : terms.introductoryOffer === 'first_week_free'
        ? 'First week free'
        : 'No introductory offer';

  return (
    <li className={editing ? 'bg-muted/30 px-4 py-4 sm:px-5' : 'px-4 py-4 sm:px-5'}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{subject.subject}</p>
            <Badge
              variant={configuredTerms && !terms.inherited ? 'secondary' : 'outline'}
              className="font-normal text-muted-foreground"
            >
              {source}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {payment} · {introductory} · effective {terms.effectiveFrom}
          </p>
        </div>
        {canEdit ? (
          <Button
            type="button"
            size="sm"
            variant={editing ? 'secondary' : 'outline'}
            aria-expanded={editing}
            aria-controls={formId}
            onClick={onToggle}
          >
            <Pencil aria-hidden />
            Change terms
          </Button>
        ) : null}
      </div>

      {editing ? (
        <form
          id={formId}
          className="mt-4 space-y-4 rounded-lg border border-border/60 bg-background p-4 animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none"
          onSubmit={onSubmit}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField
              id={`payment-option-${subject.subjectId}`}
              label="Family payment"
              required
            >
              <AdminNativeSelect
                id={`payment-option-${subject.subjectId}`}
                name="paymentOption"
                defaultValue={terms.paymentOption}
              >
                <option value="lesson_credit">Prepaid lesson credit</option>
                <option value="pay_after">Postpaid monthly billing</option>
              </AdminNativeSelect>
            </AdminField>
            <AdminField
              id={`terms-date-${subject.subjectId}`}
              label="Effective from"
              required
            >
              <Input
                id={`terms-date-${subject.subjectId}`}
                name="effectiveFrom"
                type="date"
                defaultValue={today()}
                required
              />
            </AdminField>
            <AdminField
              id={`introductory-offer-${subject.subjectId}`}
              label="Introductory offer"
              description="Once per learner and subject, on prepaid or pay-after."
            >
              <AdminNativeSelect
                id={`introductory-offer-${subject.subjectId}`}
                name="introductoryOffer"
                defaultValue={terms.introductoryOffer}
              >
                <option value="none">No introductory offer</option>
                <option value="first_recurring_lesson_free">First lesson free</option>
                <option value="first_week_free">First week free (up to 2 lessons)</option>
              </AdminNativeSelect>
            </AdminField>
            <AdminField
              id={`terms-reason-${subject.subjectId}`}
              label="Reason"
              required
              className="sm:col-span-2"
            >
              <Input
                id={`terms-reason-${subject.subjectId}`}
                name="reason"
                placeholder="For example, agreed with tutor"
                required
                maxLength={500}
              />
            </AdminField>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onToggle}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Save terms
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

/**
 * Billing staff: what one tutor is paid and what families pay for them, by subject and
 * grade (ADR-043 §1), with their pay currency, booking terms and classes. A price saved
 * here applies from its date without approval, within the academy's range.
 */
export function TutorRatesAdminPanel({
  orgId,
  orgSlug,
  tutorProfileId,
  api,
  canEdit = true,
}: {
  orgId: string;
  orgSlug: string;
  tutorProfileId: string;
  api?: TutorRatesAdminApi;
  /** Setting rates needs `billing.settings`; without it the rates are read-only. */
  canEdit?: boolean;
}) {
  const client = useMemo(
    () =>
      api ?? tutorRatesAdminApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
  );
  const classHref = (classroomId: string) =>
    `/${orgSlug}/admin/classrooms/${classroomId}`;
  const [pricing, setPricing] = useState<TutorPricingWithBoundsVM>();
  const [editing, setEditing] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [classes, setClasses] = useState<PriceTableClassVM[]>([]);
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => client.rates(tutorProfileId, today()), {
      fallback: "Could not load this tutor's rates.",
      keepMessages: true,
    });
    if (!result) return;
    setPricing(result);
    if (!result.classrooms.length) return;
    const money = await run(() => client.priceTableClasses(tutorProfileId, today()), {
      fallback: "Could not load what this tutor's classes pay.",
      keepMessages: true,
    });
    if (money) setClasses(money);
  }, [client, run, tutorProfileId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The tutor's rates may be in their own pay currency (ADR-026).
  const billingCurrency = pricing ? (pricing.billingCurrency ?? pricing.currency) : '';
  const paidInOther = Boolean(pricing && pricing.currency !== billingCurrency);
  const save = async (send: () => Promise<unknown>, effectiveFrom: string) => {
    const saved = await run(send, {
      fallback: 'Could not save the rate.',
      done: (result) => `Saved. ${rateStartMessage(effectiveFrom, result)}`,
    });
    if (saved) {
      setEditing(null);
      await load();
    }
  };

  const saveBookingTerms = (
    event: FormEvent<HTMLFormElement>,
    subject: TutorSubjectRateVM,
  ) => {
    event.preventDefault();
    if (!pricing) return;
    const data = new FormData(event.currentTarget);
    const effectiveFrom = String(data.get('effectiveFrom') ?? '');
    const reason = String(data.get('reason') ?? '').trim();
    setFormError('');
    void save(
      () =>
        client.setBookingTerms(tutorProfileId, {
          subjectId: subject.subjectId,
          effectiveFrom,
          paymentOption: String(data.get('paymentOption')) as
            | 'lesson_credit'
            | 'pay_after',
          introductoryOffer: String(data.get('introductoryOffer')) as
            | 'none'
            | 'first_recurring_lesson_free'
            | 'first_week_free',
          reason,
        }),
      effectiveFrom,
    );
  };

  /** ADR-026 step 2: pay the tutor in another currency from the first of a month. */
  const savePayCurrency = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const effectiveMonth = String(data.get('effectiveMonth') ?? '');
    void save(
      () =>
        client.setPayCurrency(tutorProfileId, {
          currency: String(data.get('currency') ?? ''),
          effectiveMonth,
          reason: String(data.get('reason') ?? '').trim(),
        }),
      `${effectiveMonth}-01`,
    );
  };

  const reasonField = (id: string) => (
    <AdminField id={`reason-${id}`} label="Reason" required>
      <Input id={`reason-${id}`} name="reason" required maxLength={500} />
    </AdminField>
  );

  return (
    <section className="space-y-6" aria-label="Tutor rates">
      <RateNotice>
        {canEdit
          ? 'Changes you make here apply from their date without approval.'
          : 'Your role can see these rates but not change them.'}
      </RateNotice>
      <ActionStatus error={error || formError} notice={notice} />
      {pricing ? (
        <RateSection
          icon={Coins}
          title="Pay currency"
          description="What this tutor is paid in. Their rates below are in it, and a booked class keeps its family’s price whatever the exchange rate does."
        >
          <li className="space-y-3 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">
                  Paid in {pricing.currency}
                  {paidInOther ? (
                    <Badge variant="secondary" className="ml-2">
                      Not {billingCurrency}
                    </Badge>
                  ) : null}
                </p>
                <p className="text-sm text-muted-foreground">
                  {pricing.upcomingPayCurrency
                    ? `From ${pricing.upcomingPayCurrency.effectiveMonth}: ${pricing.upcomingPayCurrency.currency}.`
                    : paidInOther
                      ? `Each month's ${pricing.currency} rate is under Settings → Payments → Billing rules.`
                      : 'The billing currency.'}
                </p>
                <p className="text-sm text-muted-foreground">
                  {pricing.payRequest
                    ? payRequestLine(pricing.payRequest)
                    : 'No rate asked for.'}
                </p>
              </div>
              {canEdit ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    setEditing(editing === 'pay-currency' ? null : 'pay-currency')
                  }
                >
                  <Pencil className="size-4" aria-hidden />
                  Change
                </Button>
              ) : null}
            </div>
            {editing === 'pay-currency' ? (
              <form
                className="grid gap-3 sm:grid-cols-3"
                aria-label="Change pay currency"
                onSubmit={savePayCurrency}
              >
                <AdminField id="pay-currency" label="Currency" required>
                  <AdminNativeSelect
                    id="pay-currency"
                    name="currency"
                    required
                    defaultValue={pricing.currency}
                  >
                    {currencyOptions().map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </AdminNativeSelect>
                </AdminField>
                <AdminField id="pay-currency-month" label="From month" required>
                  <Input
                    id="pay-currency-month"
                    name="effectiveMonth"
                    type="month"
                    required
                    min={today().slice(0, 7)}
                    defaultValue={today().slice(0, 7)}
                  />
                </AdminField>
                {reasonField('pay-currency')}
                <div className="sm:col-span-3">
                  <Button type="submit" size="sm" disabled={busy}>
                    Save pay currency
                  </Button>
                </div>
              </form>
            ) : null}
          </li>
        </RateSection>
      ) : null}
      <section className="space-y-3" aria-label="Prices by subject and grade">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <HandCoins className="size-4 text-muted-foreground" aria-hidden />
            Prices by subject and grade
          </h3>
          <p className="text-sm text-muted-foreground">
            What this tutor is paid and what families pay for an hour with them. Without a
            price here, the subject’s or academy’s applies.
          </p>
        </div>
        {pricing ? (
          <PriceTableSection
            // A new pay currency changes what the table starts on.
            key={`${pricing.currency}|${pricing.upcomingPayCurrency?.currency ?? ''}`}
            of={{ tutorProfileId }}
            client={client}
            canEdit={canEdit}
            payCurrencies={
              pricing.upcomingPayCurrency ? [pricing.upcomingPayCurrency.currency] : []
            }
            classHref={classHref}
            onSaved={load}
          />
        ) : null}
      </section>

      <RateSection
        icon={BookOpen}
        title="Booking terms"
        description="Choose how families pay and the introductory offer for each subject. Academy class-offering terms apply until you save a tutor-specific version."
        count={pricing?.subjects.length}
      >
        {pricing?.subjects.map((subject) => (
          <BookingTermsRow
            key={`terms-${subject.subjectId}-${subject.bookingTerms?.effectiveFrom ?? 'none'}`}
            subject={subject}
            currency={pricing.currency}
            canEdit={canEdit}
            busy={busy}
            editing={editing === `terms:${subject.subjectId}`}
            onToggle={() =>
              setEditing(
                editing === `terms:${subject.subjectId}`
                  ? null
                  : `terms:${subject.subjectId}`,
              )
            }
            onSubmit={(event) => saveBookingTerms(event, subject)}
          />
        ))}
      </RateSection>

      <RateSection
        icon={School}
        title="Classrooms"
        description="What each class pays for an hour now. Change one on the class’s page, under Billing."
        count={pricing?.classrooms.length}
        empty={
          pricing && !pricing.classrooms.length
            ? {
                title: 'No classrooms yet',
                description: 'Class prices appear here once this tutor teaches a class.',
              }
            : null
        }
      >
        {pricing?.classrooms.map((classroom) => (
          <ClassMoneyRow
            key={classroom.classroomId}
            classroom={classroom}
            money={classes.find((room) => room.classroomId === classroom.classroomId)}
            currency={pricing.currency}
            href={classHref(classroom.classroomId)}
          />
        ))}
      </RateSection>
    </section>
  );
}

/** One of the tutor's classes, read-only: its prices change on its own page (ADR-043 §1). */
function ClassMoneyRow({
  classroom,
  money,
  currency,
  href,
}: {
  classroom: TutorClassroomRateVM;
  money?: PriceTableClassVM;
  currency: string;
  href: string;
}) {
  const { pendingRate } = classroom;
  const families = money?.families
    ?.map(
      (family) =>
        `${family.count > 1 ? `${family.count} families pay` : 'Family pays'} ${formatMinor(family.hourlyMinor, family.currency)}`,
    )
    .join(' · ');
  const margin = money?.margin;
  return (
    <li className="space-y-1 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link className="font-medium hover:underline" href={href}>
          {classroom.classroom}
        </Link>
        <p className="text-sm tabular-nums">
          {money?.tutorHourlyMinor != null
            ? `Tutor gets ${formatMinor(money.tutorHourlyMinor, currency)} an hour`
            : 'Not priced yet'}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        {[
          classroom.learnerDisplayName,
          classroom.subject,
          classroom.inBilling ? null : 'Not in billing yet',
          families,
        ]
          .filter(Boolean)
          .join(' · ')}
        {margin ? (
          <span className={margin.amountMinor < 0 ? 'text-warning' : undefined}>
            {margin.amountMinor < 0
              ? ` · Academy loses ${formatMinor(-margin.amountMinor, margin.currency)}`
              : ` · Academy keeps ${formatMinor(margin.amountMinor, margin.currency)}`}
          </span>
        ) : null}
      </p>
      {pendingRate ? (
        <p className="text-xs text-muted-foreground">
          The tutor asked for {formatMinor(pendingRate.amountMinor, currency)} a lesson
          from {pendingRate.effectiveFrom}. Decide it under Billing → Tutor rates.
        </p>
      ) : null}
    </li>
  );
}

/** What the tutor last asked to be paid (ADR-043 §2), and what was decided. */
export function payRequestLine(request: TutorPayRequestVM) {
  const asked = `Asked for ${payRequestSummary(request, formatMinor).join('; ')}`;
  if (request.status === 'approved')
    return `Pay approved from ${request.approvedEffectiveMonth}: ${payRequestSummary(
      {
        ...request,
        currency: request.approvedCurrency ?? request.currency,
        hourlyRateMinor: request.approvedHourlyRateMinor,
      },
      formatMinor,
    ).join('; ')}.`;
  if (request.status === 'declined')
    return `${asked}; declined: ${request.decisionReason ?? 'no reason given'}.`;
  return `${asked}${request.needsReview ? `, with no range in ${request.currency} to check it against` : ''}. Review it under Billing → Tutor rates.`;
}
