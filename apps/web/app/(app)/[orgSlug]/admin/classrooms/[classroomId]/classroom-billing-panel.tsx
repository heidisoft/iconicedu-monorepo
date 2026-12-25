'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { HandCoins, History, ReceiptText, School } from 'lucide-react';
import { rateStartMessage } from '@iconicedu/shared-types';
import type {
  ClassroomBillingAuditEventVM,
  ClassroomBillingVM,
  TutorRateVersionVM,
} from '@iconicedu/shared-types';
import { Badge, Input } from '@iconicedu/ui-web';
import { AdminField } from '@iconicedu/web/components/admin/admin-form';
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
import {
  RateNotice,
  RateRow,
  RateSection,
} from '@iconicedu/web/components/rates/rate-list';
import { ClassroomPriceRow } from '@iconicedu/web/components/rates/classroom-price-row';

function today() {
  return new Date().toISOString().slice(0, 10);
}

const PAYMENT_OPTION_LABEL = {
  lesson_credit: 'Prepaid credit',
  pay_after: 'Postpaid monthly',
} as const;

const ENROLLMENT_STATUS_LABEL = {
  active: 'Active',
  paused: 'Paused',
  withdrawn: 'Withdrawn',
} as const;

/** What each audited change set, in staff's words. */
const CHANGE_LABEL: Record<string, string> = {
  classroom_family_price: 'Family price',
  classroom_rate: 'Tutor pay (agreement)',
  classroom_margin: 'Classroom margin',
  tutor_classroom_rate: "Tutor's own rate",
};

/** The classroom rate paying lessons now: the newer of the staff agreement and the tutor's own. */
function currentTutorRate(rates: ClassroomBillingVM['rates']) {
  const academy = rates?.academyRate ?? null;
  const own = rates?.currentRate ?? null;
  if (academy && own) {
    return own.effectiveFrom > academy.effectiveFrom
      ? { rate: own, label: "Tutor's classroom rate" }
      : { rate: academy, label: 'Classroom agreement' };
  }
  if (academy) return { rate: academy, label: 'Classroom agreement' };
  if (own) return { rate: own, label: "Tutor's classroom rate" };
  return { rate: null, label: undefined };
}

/** A family price of 0 has ended, so the tutor or subject price applies again. */
function livePrice(price: TutorRateVersionVM | null | undefined) {
  return price && price.amountMinor > 0 ? price : null;
}

function changeAmount(event: ClassroomBillingAuditEventVM) {
  if (event.amountMinor === null) return null;
  if (event.marginUnit === 'percentage') return `${event.amountMinor / 100}%`;
  return event.currency
    ? formatMinor(event.amountMinor, event.currency)
    : String(event.amountMinor);
}

function HistoryRow({ event }: { event: ClassroomBillingAuditEventVM }) {
  const amount = changeAmount(event);
  const when = new Date(event.createdAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const label =
    (event.kind && CHANGE_LABEL[event.kind]) ?? event.action.replace(/_/g, ' ');
  return (
    <li className="space-y-1 px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">{label}</p>
        {amount ? (
          <Badge variant="secondary" className="font-normal tabular-nums">
            {event.amountMinor === 0 && !event.marginUnit ? 'Ended' : amount}
          </Badge>
        ) : null}
        {event.effectiveFrom ? (
          <span className="text-sm text-muted-foreground">
            from {event.effectiveFrom}
            {event.requestedFrom ? ` (asked for ${event.requestedFrom})` : ''}
          </span>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        {[event.actorName ?? event.actorKind, when].join(' · ')}
      </p>
      <p className="text-sm">{event.reason}</p>
      {event.tutorAgreement ? (
        <p className="text-sm text-muted-foreground">
          Agreement with tutor: {event.tutorAgreement}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Billing staff, on a classroom's admin page: who pays, what the family pays and
 * the tutor gets here, and every audited change. Saving goes through the same
 * classroom overrides as the tutor's rates page, so both stay in step.
 */
export function ClassroomBillingPanel({
  orgId,
  classroomId,
  canEdit,
  api,
}: {
  orgId: string;
  classroomId: string;
  /** Changing prices needs `billing.settings`; without it the tab is read-only. */
  canEdit: boolean;
  api?: TutorRatesAdminApi;
}) {
  const client = useMemo(
    () =>
      api ?? tutorRatesAdminApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
  );
  const [billing, setBilling] = useState<ClassroomBillingVM>();
  const [editing, setEditing] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => client.classroomBilling(classroomId, today()), {
      fallback: "Could not load this classroom's billing.",
      keepMessages: true,
    });
    if (result) setBilling(result);
  }, [classroomId, client, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const rateCurrency = billing?.rateCurrency ?? '';
  const billingCurrency = billing?.billingCurrency ?? '';
  const rates = billing?.rates ?? null;

  const readForm = (event: FormEvent<HTMLFormElement>, currency: string) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const amount = parseMajorToMinor(String(data.get('amount') ?? ''), currency);
    if (amount === null) {
      setFormError('Enter the amount like 45.00.');
      return null;
    }
    setFormError('');
    return {
      currency,
      amount,
      effectiveFrom: String(data.get('effectiveFrom') ?? ''),
      reason: String(data.get('reason') ?? '').trim(),
      tutorAgreement: String(data.get('tutorAgreement') ?? '').trim(),
    };
  };

  const save = async (send: () => Promise<unknown>, effectiveFrom: string) => {
    const saved = await run(send, {
      fallback: 'Could not save the price.',
      done: (result) => `Saved. ${rateStartMessage(effectiveFrom, result)}`,
    });
    if (saved) {
      setEditing(null);
      await load();
    }
  };

  const rowProps = (key: string, currency: string) => ({
    money: (amount: number) => formatMinor(amount, currency),
    currency,
    canSubmit: canEdit,
    requireStaffApproval: false,
    busy,
    editing: editing === key,
    onToggle: () => setEditing(editing === key ? null : key),
  });

  const reasonField = (id: string) => (
    <AdminField id={`reason-${id}`} label="Reason" required>
      <Input id={`reason-${id}`} name="reason" required maxLength={500} />
    </AdminField>
  );

  const enrollment = billing?.enrollment ?? null;
  const price = billing?.hourlyPrice ?? null;
  const tutorRate = currentTutorRate(rates);
  const familyPrice = livePrice(rates?.familyPrice?.current);
  const familyUpcoming = livePrice(rates?.familyPrice?.upcoming);
  const withoutIt = price
    ? `Without it: families pay ${formatMinor(price.familyMinor, billingCurrency)} an hour · tutor ${formatMinor(price.tutorPayMinor, billingCurrency)} · academy ${formatMinor(price.marginMinor, billingCurrency)}.`
    : null;

  return (
    <section className="space-y-6" aria-label="Classroom billing">
      <RateNotice>
        {canEdit
          ? 'Changes apply from their date and are recorded in the history below.'
          : 'Your role can see this classroom’s billing but not change it.'}
      </RateNotice>
      <ActionStatus error={error || formError} notice={notice} />

      <RateSection
        icon={ReceiptText}
        title="Enrollment"
        description="Who pays for this classroom and how. A classroom joins billing when a family books it."
        empty={
          billing && !enrollment
            ? {
                title: 'Not in billing yet',
                description:
                  'No family has booked this classroom. Book it under Billing → Booking to start billing.',
              }
            : null
        }
      >
        {enrollment ? (
          <li className="flex flex-wrap items-start gap-x-6 gap-y-3 px-4 py-4 sm:px-5">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium">{enrollment.familyName ?? 'Family'}</p>
                <Badge
                  variant={enrollment.status === 'active' ? 'secondary' : 'outline'}
                  className="font-normal"
                >
                  {ENROLLMENT_STATUS_LABEL[enrollment.status]}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                {[
                  enrollment.learnerName,
                  enrollment.subject,
                  billing?.tutor?.name ? `with ${billing.tutor.name}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Payment</dt>
              <dd>{PAYMENT_OPTION_LABEL[enrollment.paymentOption]}</dd>
              <dt className="text-muted-foreground">Billing since</dt>
              <dd className="tabular-nums">{enrollment.billingStartDate}</dd>
            </dl>
          </li>
        ) : null}
      </RateSection>

      {billing && !billing.priceable ? (
        <RateNotice>
          Only active one-to-one classrooms have their own prices. This classroom uses its
          tutor’s and subject’s prices.
        </RateNotice>
      ) : null}
      {billing?.priceable && !billing.tutor ? (
        <RateNotice>Add a tutor to this classroom to set its prices.</RateNotice>
      ) : null}

      {rates ? (
        <>
          <RateSection
            icon={HandCoins}
            title="Family price"
            description={
              familyPrice || familyUpcoming
                ? `This family has its own price, agreed before classroom pricing stopped. It keeps applying to this family's lessons until you end it; it can't be changed. Then the tutor's or subject's family pricing applies. For a special price, give the family a discount instead.`
                : `What families pay for this tutor comes from the tutor's, subject's or academy's family pricing. For a special price for this family, give them a discount instead.`
            }
          >
            {familyPrice || familyUpcoming ? (
              <ClassroomPriceRow
                id={classroomId}
                title="This family"
                detail={withoutIt}
                price={familyPrice}
                upcoming={rates.familyPrice?.upcoming ?? null}
                money={(amount) => formatMinor(amount, billingCurrency)}
                canEdit={canEdit}
                busy={busy}
                editing={editing === 'family'}
                onToggle={() => setEditing(editing === 'family' ? null : 'family')}
                onSubmit={(effectiveFrom, reason) => {
                  setFormError('');
                  void save(
                    () =>
                      client.endClassroomFamilyPrice(classroomId, {
                        currency: billingCurrency,
                        effectiveFrom,
                        reason,
                      }),
                    effectiveFrom,
                  );
                }}
              />
            ) : (
              <li className="px-4 py-4 text-sm text-muted-foreground sm:px-5">
                {price
                  ? `Families pay ${formatMinor(price.familyMinor, billingCurrency)} an hour for this tutor now.`
                  : 'Not priced yet.'}
              </li>
            )}
          </RateSection>

          <RateSection
            icon={School}
            title="Tutor pay"
            description={`What ${billing?.tutor?.name ?? 'the tutor'} is paid per hour here, in ${rateCurrency}. It replaces their subject rate for this classroom. Between a rate agreed here and one the tutor set, the newer one applies.`}
          >
            <RateRow
              id={`classroom-rate-${classroomId}`}
              title={billing?.tutor?.name ?? 'Tutor'}
              detail={
                rates.inBilling ? null : 'Applies once the classroom is in billing.'
              }
              rates={{
                currentRate: tutorRate.rate,
                upcomingRate: rates.upcomingRate,
                pendingRate: rates.pendingRate,
              }}
              currentLabel={tutorRate.label}
              fallback={billing?.subjectRate ?? null}
              fallbackLabel="Subject rate"
              extraFields={
                <>
                  <AdminField
                    id={`agreement-${classroomId}`}
                    label="Agreement with tutor"
                    required
                  >
                    <Input
                      id={`agreement-${classroomId}`}
                      name="tutorAgreement"
                      required
                      maxLength={500}
                    />
                  </AdminField>
                  {reasonField(`classroom-${classroomId}`)}
                </>
              }
              {...rowProps('rate', rateCurrency)}
              onSubmit={(event) => {
                const input = readForm(event, rateCurrency);
                if (!input) return;
                void save(
                  () => client.setClassroomRate(classroomId, input),
                  input.effectiveFrom,
                );
              }}
            />
          </RateSection>
        </>
      ) : null}

      <RateSection
        icon={History}
        title="History"
        description="Every pricing change for this classroom, newest first."
        count={billing?.history.length}
        empty={
          billing && !billing.history.length
            ? {
                title: 'No changes yet',
                description: 'Price changes for this classroom appear here.',
              }
            : null
        }
      >
        {billing?.history.map((event) => (
          <HistoryRow key={event.id} event={event} />
        ))}
      </RateSection>
    </section>
  );
}
