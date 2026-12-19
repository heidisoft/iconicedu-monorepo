'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { rateStartMessage } from '@iconicedu/shared-types';
import type {
  TutorClassroomRateVM,
  TutorPayRequestVM,
  TutorPricingWithBoundsVM,
  TutorRateBoundsVM,
  TutorRateVersionVM,
  TutorSubjectRateVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { currencyOptions } from '@iconicedu/utils';
import {
  AdminField,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import {
  tutorRatesAdminApi,
  type TutorRatesAdminApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import {
  ActionStatus,
  useStaffAction,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { BookOpen, Coins, HandCoins, Pencil, Percent, School } from 'lucide-react';
import { TutorMarginRow, type TutorMarginChoice } from './tutor-margin-row';
import {
  RateNotice,
  RateRow,
  RateSection,
} from '@iconicedu/web/components/rates/rate-list';

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** The classroom rate paying lessons now: the newer of the staff agreement and the tutor's own. */
function classroomCurrent(classroom: TutorClassroomRateVM) {
  const { academyRate, currentRate } = classroom;
  if (academyRate && currentRate) {
    return currentRate.effectiveFrom > academyRate.effectiveFrom
      ? { rate: currentRate, label: "Tutor's classroom rate" }
      : { rate: academyRate, label: 'Classroom agreement' };
  }
  if (academyRate) return { rate: academyRate, label: 'Classroom agreement' };
  if (currentRate) return { rate: currentRate, label: "Tutor's classroom rate" };
  return { rate: null, label: undefined };
}

/** Where a subject's price for this tutor comes from, in staff's words (ADR-026). */
const PRICE_SOURCE: Record<
  NonNullable<TutorSubjectRateVM['hourlyPrice']>['source'],
  string
> = {
  tutor_subject_family_price: "this tutor's price for the subject",
  tutor_subject_margin: "this tutor's margin for the subject",
  tutor_family_price: "this tutor's price",
  tutor_margin: "this tutor's margin",
  subject_family_price: "the subject's family price",
  subject: "the subject's margin",
  organization_family_price: "the academy's family price",
  organization: "the academy's margin",
};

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
 * Billing staff: what one tutor is paid for each subject and each classroom.
 * A subject rate staff set applies at once, within the academy's bounds; a
 * classroom rate is a staff agreement with the tutor for that classroom.
 */
export function TutorRatesAdminPanel({
  orgId,
  tutorProfileId,
  api,
  canEdit = true,
}: {
  orgId: string;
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
  const [pricing, setPricing] = useState<TutorPricingWithBoundsVM>();
  const [editing, setEditing] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => client.rates(tutorProfileId, today()), {
      fallback: "Could not load this tutor's rates.",
      keepMessages: true,
    });
    if (result) setPricing(result);
  }, [client, run, tutorProfileId]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = (amount: number) =>
    pricing ? formatMinor(amount, pricing.currency) : '';
  // Family prices and the hourly split are in the billing currency; the tutor's
  // rates may be in their own pay currency (ADR-026).
  const billingCurrency = pricing ? (pricing.billingCurrency ?? pricing.currency) : '';
  const billingMoney = (amount: number) =>
    pricing ? formatMinor(amount, billingCurrency) : '';
  const paidInOther = Boolean(pricing && pricing.currency !== billingCurrency);
  const subjectRates = new Map(
    pricing?.subjects.map((subject) => [subject.subjectId, subject]) ?? [],
  );

  const readForm = (
    event: FormEvent<HTMLFormElement>,
    bounds: TutorRateBoundsVM | null,
    currency = pricing?.currency ?? '',
  ) => {
    event.preventDefault();
    if (!pricing) return null;
    const data = new FormData(event.currentTarget);
    const amount = parseMajorToMinor(String(data.get('amount') ?? ''), currency);
    const effectiveFrom = String(data.get('effectiveFrom') ?? '');
    const reason = String(data.get('reason') ?? '').trim();
    const tutorAgreement = String(data.get('tutorAgreement') ?? '').trim();
    if (amount === null) {
      setFormError('Enter the rate as an amount, like 45.00.');
      return null;
    }
    if (bounds && (amount < bounds.minimumMinor || amount > bounds.maximumMinor)) {
      setFormError(
        `Choose a rate from ${money(bounds.minimumMinor)} to ${money(bounds.maximumMinor)}.`,
      );
      return null;
    }
    setFormError('');
    return {
      currency,
      amount,
      effectiveFrom,
      reason,
      tutorAgreement,
    };
  };

  const save = async (
    send: () => Promise<unknown>,
    effectiveFrom: string,
    warning?: string | null,
  ) => {
    const saved = await run(send, {
      fallback: 'Could not save the rate.',
      done: (result) =>
        [`Saved. ${rateStartMessage(effectiveFrom, result)}`, warning]
          .filter(Boolean)
          .join(' '),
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

  /** A family price of 0 has ended, so nothing of the tutor's applies. */
  const livePrice = (price: TutorRateVersionVM | null | undefined) =>
    price && price.amountMinor > 0 ? price : null;

  /** One hour as a new booking costs now: what families pay, the tutor gets and the academy keeps. */
  const hourlyDetail = (subject: TutorSubjectRateVM) => {
    const price = subject.hourlyPrice;
    if (!price)
      return paidInOther
        ? `Not priced yet: a tutor paid in ${pricing?.currency} needs a rate in ${pricing?.currency}, and the month needs a ${pricing?.currency} exchange rate.`
        : 'Not priced yet: the subject needs a default rate and a class offering.';
    // ADR-026 step 2: the tutor's pay in their own currency, and the rate used.
    const tutor =
      price.payCurrency && price.tutorPayLocalMinor !== undefined
        ? `${formatMinor(price.tutorPayLocalMinor, price.payCurrency)} (${billingMoney(price.tutorPayMinor)} at ${price.rate} ${price.payCurrency} per ${billingCurrency}${price.rateEstimated ? ', estimated' : ''})`
        : billingMoney(price.tutorPayMinor);
    const split = `Families pay ${billingMoney(price.familyMinor)} an hour · tutor ${tutor} · academy ${billingMoney(price.marginMinor)}, from ${PRICE_SOURCE[price.source]}.`;
    return price.marginMinor < 0
      ? `${split} The tutor costs more than the price, so each hour loses ${billingMoney(-price.marginMinor)}.`
      : split;
  };

  /** Warn only (ADR-026): a price below the tutor's pay is saved, and staff are told. */
  const belowPay = (amount: number, tutorPayMinor: number) =>
    amount > 0 && amount < tutorPayMinor
      ? `This is below the tutor's pay of ${billingMoney(tutorPayMinor)} an hour, so the academy loses ${billingMoney(tutorPayMinor - amount)} on each hour.`
      : null;

  const rowProps = (key: string, inBilling = false) => ({
    money: inBilling ? billingMoney : money,
    currency: inBilling ? billingCurrency : (pricing?.currency ?? ''),
    canSubmit: canEdit,
    requireStaffApproval: false,
    busy,
    editing: editing === key,
    onToggle: () => setEditing(editing === key ? null : key),
  });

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

  /** ADR-027: a margin for the tutor, or "none", which ends the level with a family price of 0. */
  const saveMargin = (choice: TutorMarginChoice, subjectId?: string) => {
    setFormError('');
    void save(
      () =>
        choice.model === 'none'
          ? client.setFamilyPrice(tutorProfileId, {
              ...(subjectId ? { subjectId } : {}),
              currency: billingCurrency,
              amount: 0,
              effectiveFrom: choice.effectiveFrom,
              reason: choice.reason,
            })
          : client.setTutorMargin(tutorProfileId, {
              ...(subjectId ? { subjectId } : {}),
              currency: billingCurrency,
              marginUnit: choice.model,
              amount: choice.amount,
              effectiveFrom: choice.effectiveFrom,
              reason: choice.reason,
            }),
      choice.effectiveFrom,
    );
  };

  /** Whether a subject's lessons with this tutor are priced by the tutor's margin now. */
  const marginDetail = (subject: TutorSubjectRateVM) => {
    const source = subject.hourlyPrice?.source;
    if (!source) return null;
    if (source === 'tutor_subject_margin') return 'Prices this subject now.';
    return subject.margin?.current
      ? `Not used now: this subject is priced from ${PRICE_SOURCE[source]}.`
      : `Priced from ${PRICE_SOURCE[source]}.`;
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
          description={`What this tutor is paid in. Families are always billed in ${billingCurrency}. A tutor paid in another currency gets the same amount in it every month and needs their rates in it. With a margin, families pay that pay converted at the month's rate plus the margin, rounded up to the next half ${billingCurrency}; a family price keeps the price fixed whatever the rate. A booked class keeps its price either way.`}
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
                {pricing.payRequest ? (
                  <p className="text-sm text-muted-foreground">
                    {payRequestLine(pricing.payRequest)}
                  </p>
                ) : null}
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
      <RateSection
        icon={BookOpen}
        title="Subjects"
        count={pricing?.subjects.length}
        empty={
          pricing && !pricing.subjects.length
            ? {
                title: 'No subjects yet',
                description: 'This tutor has no subjects set up for booking yet.',
              }
            : null
        }
      >
        {pricing?.subjects.map((subject) => (
          <RateRow
            key={subject.subjectId}
            id={`admin-${subject.subjectId}`}
            title={subject.subject}
            rates={subject}
            fallback={subject.defaultRate}
            fallbackLabel="Academy default"
            currentLabel="Tutor's rate"
            detail={
              subject.rateBounds
                ? `Allowed tutor rate: ${money(subject.rateBounds.minimumMinor)}–${money(subject.rateBounds.maximumMinor)}`
                : 'No tutor rate range configured for this subject'
            }
            extraFields={reasonField(`subject-${subject.subjectId}`)}
            {...rowProps(`subject:${subject.subjectId}`)}
            onSubmit={(event) => {
              const input = readForm(event, subject.rateBounds ?? null);
              if (!input) return;
              void save(
                () =>
                  client.setSubjectRate({
                    subjectId: subject.subjectId,
                    tutorProfileId,
                    currency: input.currency,
                    amount: input.amount,
                    effectiveFrom: input.effectiveFrom,
                    reason: input.reason,
                  }),
                input.effectiveFrom,
              );
            }}
          />
        ))}
      </RateSection>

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
        icon={HandCoins}
        title="Family prices"
        description="What families pay per hour for this tutor, whatever the tutor is paid: the academy keeps the difference. A price for one family's classroom comes first, then one subject, then all subjects. Tutor and subject prices apply to new bookings from their date; a classroom price applies to that family's lessons from its date. Of a price and the tutor's margin below at the same level, the newer applies. Enter 0 to end one."
        count={
          pricing ? pricing.subjects.length + 1 + pricing.classrooms.length : undefined
        }
      >
        {pricing ? (
          <RateRow
            id="admin-family-price-all"
            title="All subjects"
            rates={{
              currentRate: livePrice(pricing.familyPrice?.current),
              upcomingRate: pricing.familyPrice?.upcoming ?? null,
              pendingRate: null,
            }}
            fallback={null}
            fallbackLabel="Academy pricing"
            currentLabel="Tutor's price"
            amountLabel={`Families pay per hour (${billingCurrency})`}
            submitLabel="Save price"
            detail="Used for every subject without its own price below."
            extraFields={reasonField('family-price-all')}
            {...rowProps('family:all', true)}
            onSubmit={(event) => {
              const input = readForm(event, null, billingCurrency);
              if (!input) return;
              const highestPay = Math.max(
                0,
                ...pricing.subjects.map(
                  (subject) => subject.hourlyPrice?.tutorPayMinor ?? 0,
                ),
              );
              void save(
                () =>
                  client.setFamilyPrice(tutorProfileId, {
                    currency: input.currency,
                    amount: input.amount,
                    effectiveFrom: input.effectiveFrom,
                    reason: input.reason,
                  }),
                input.effectiveFrom,
                belowPay(input.amount, highestPay),
              );
            }}
          />
        ) : null}
        {pricing?.subjects.map((subject) => (
          <RateRow
            key={`family-${subject.subjectId}`}
            id={`admin-family-price-${subject.subjectId}`}
            title={subject.subject}
            rates={{
              currentRate: livePrice(subject.familyPrice?.current),
              upcomingRate: subject.familyPrice?.upcoming ?? null,
              pendingRate: null,
            }}
            fallback={null}
            fallbackLabel="Academy pricing"
            currentLabel="Tutor's price"
            amountLabel={`Families pay per hour (${billingCurrency})`}
            submitLabel="Save price"
            detail={hourlyDetail(subject)}
            extraFields={reasonField(`family-price-${subject.subjectId}`)}
            {...rowProps(`family:${subject.subjectId}`, true)}
            onSubmit={(event) => {
              const input = readForm(event, null, billingCurrency);
              if (!input) return;
              void save(
                () =>
                  client.setFamilyPrice(tutorProfileId, {
                    subjectId: subject.subjectId,
                    currency: input.currency,
                    amount: input.amount,
                    effectiveFrom: input.effectiveFrom,
                    reason: input.reason,
                  }),
                input.effectiveFrom,
                belowPay(input.amount, subject.hourlyPrice?.tutorPayMinor ?? 0),
              );
            }}
          />
        ))}
        {pricing?.classrooms.map((classroom) => {
          const subject = classroom.subjectId
            ? subjectRates.get(classroom.subjectId)
            : undefined;
          return (
            <RateRow
              key={`family-classroom-${classroom.classroomId}`}
              id={`admin-family-price-classroom-${classroom.classroomId}`}
              title={`${classroom.classroom} (one family)`}
              rates={{
                currentRate: livePrice(classroom.familyPrice?.current),
                upcomingRate: classroom.familyPrice?.upcoming ?? null,
                pendingRate: null,
              }}
              fallback={null}
              fallbackLabel="Tutor or subject price"
              currentLabel="Family's price"
              amountLabel={`This family pays per hour (${billingCurrency})`}
              submitLabel="Save price"
              detail={[
                classroom.learnerDisplayName,
                classroom.subject,
                'Comes before the tutor and subject prices. A rise gives the family notice first.',
              ]
                .filter(Boolean)
                .join(' · ')}
              extraFields={reasonField(`family-price-classroom-${classroom.classroomId}`)}
              {...rowProps(`family:classroom:${classroom.classroomId}`, true)}
              onSubmit={(event) => {
                const input = readForm(event, null, billingCurrency);
                if (!input) return;
                void save(
                  () =>
                    client.setClassroomFamilyPrice(classroom.classroomId, {
                      currency: input.currency,
                      amount: input.amount,
                      effectiveFrom: input.effectiveFrom,
                      reason: input.reason,
                    }),
                  input.effectiveFrom,
                  belowPay(input.amount, subject?.hourlyPrice?.tutorPayMinor ?? 0),
                );
              }}
            />
          );
        })}
      </RateSection>

      <RateSection
        icon={Percent}
        title="Academy margin for this tutor"
        description={`Instead of a family price, add the academy's margin to this tutor's pay: a fixed amount a lesson or a percentage. ${paidInOther ? `Their ${pricing?.currency} pay is converted at the month's rate and the price is rounded up to the next half ${billingCurrency}. ` : ''}Of this tutor's margin and family price at the same level, the newer applies. A subject's own setting comes before all subjects. Choose None to go back to the subject or academy pricing. Applies to new bookings from its date.`}
        count={pricing ? pricing.subjects.length + 1 : undefined}
      >
        {pricing ? (
          <TutorMarginRow
            id="admin-margin-all"
            title="All subjects"
            detail={(() => {
              const using = pricing.subjects.filter(
                (subject) => subject.hourlyPrice?.source === 'tutor_margin',
              ).length;
              return using
                ? `Prices ${using} of ${pricing.subjects.length} subjects now.`
                : 'Used for every subject without its own margin or price.';
            })()}
            margin={pricing.margin}
            currency={billingCurrency}
            canEdit={canEdit}
            busy={busy}
            editing={editing === 'margin:all'}
            onToggle={() => setEditing(editing === 'margin:all' ? null : 'margin:all')}
            onError={setFormError}
            onSubmit={(choice) => saveMargin(choice)}
          />
        ) : null}
        {pricing?.subjects.map((subject) => (
          <TutorMarginRow
            key={`margin-${subject.subjectId}`}
            id={`admin-margin-${subject.subjectId}`}
            title={subject.subject}
            detail={marginDetail(subject)}
            margin={subject.margin}
            currency={billingCurrency}
            canEdit={canEdit}
            busy={busy}
            editing={editing === `margin:${subject.subjectId}`}
            onToggle={() =>
              setEditing(
                editing === `margin:${subject.subjectId}`
                  ? null
                  : `margin:${subject.subjectId}`,
              )
            }
            onError={setFormError}
            onSubmit={(choice) => saveMargin(choice, subject.subjectId)}
          />
        ))}
      </RateSection>

      <RateSection
        icon={School}
        title="Classrooms"
        description="A classroom rate replaces the subject rate for that classroom. Between a rate agreed here and one the tutor set, the newer one applies."
        count={pricing?.classrooms.length}
        empty={
          pricing && !pricing.classrooms.length
            ? {
                title: 'No one-to-one classrooms yet',
                description:
                  'Classroom rates appear here once this tutor teaches a one-to-one class.',
              }
            : null
        }
      >
        {pricing?.classrooms.map((classroom) => {
          const subjectRate = classroom.subjectId
            ? subjectRates.get(classroom.subjectId)
            : undefined;
          const current = classroomCurrent(classroom);
          return (
            <RateRow
              key={classroom.classroomId}
              id={`admin-classroom-${classroom.classroomId}`}
              title={classroom.classroom}
              detail={[
                classroom.learnerDisplayName,
                classroom.subject,
                classroom.inBilling ? null : 'Not in billing yet',
              ]
                .filter(Boolean)
                .join(' · ')}
              rates={{
                currentRate: current.rate,
                upcomingRate: classroom.upcomingRate,
                pendingRate: classroom.pendingRate,
              }}
              currentLabel={current.label}
              fallback={subjectRate?.currentRate ?? subjectRate?.defaultRate ?? null}
              fallbackLabel="Subject rate"
              extraFields={
                <>
                  <AdminField
                    id={`agreement-${classroom.classroomId}`}
                    label="Agreement with tutor"
                    required
                  >
                    <Input
                      id={`agreement-${classroom.classroomId}`}
                      name="tutorAgreement"
                      required
                      maxLength={500}
                    />
                  </AdminField>
                  {reasonField(`classroom-${classroom.classroomId}`)}
                </>
              }
              {...rowProps(`classroom:${classroom.classroomId}`)}
              onSubmit={(event) => {
                const input = readForm(event, null);
                if (!input) return;
                void save(
                  () => client.setClassroomRate(classroom.classroomId, input),
                  input.effectiveFrom,
                );
              }}
            />
          );
        })}
      </RateSection>
    </section>
  );
}

/** ADR-026 step 2c: what the tutor asked for at sign-up, and what was decided. */
export function payRequestLine(request: TutorPayRequestVM) {
  const asked = `${formatMinor(request.hourlyRateMinor, request.currency)} an hour`;
  if (request.status === 'approved' && request.approvedCurrency)
    return `Asked for ${asked} at sign-up; approved ${formatMinor(request.approvedHourlyRateMinor ?? 0, request.approvedCurrency)} an hour from ${request.approvedEffectiveMonth}.`;
  if (request.status === 'declined')
    return `Asked for ${asked} at sign-up; declined: ${request.decisionReason ?? 'no reason given'}.`;
  return `Asked for ${asked} at sign-up. Review it under Billing → Tutor rates.`;
}
