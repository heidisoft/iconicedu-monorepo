'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { HandCoins, History, Users } from 'lucide-react';
import { rateStartMessage } from '@iconicedu/shared-types';
import type {
  ClassroomBillingAuditEventVM,
  ClassroomBillingVM,
  ClassroomStudentBillingVM,
} from '@iconicedu/shared-types';
import { Badge } from '@iconicedu/ui-web';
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
import { RateNotice, RateSection } from '@iconicedu/web/components/rates/rate-list';
import {
  ClassPricesRow,
  classTutorPay,
  ownPrice,
  type ClassPricesInput,
} from '@iconicedu/web/components/rates/class-prices';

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
  classroom_rate: 'Tutor pay',
  classroom_margin: 'Classroom margin',
  tutor_classroom_rate: "Tutor's own rate",
};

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
  // Changes saved before ADR-042 kept the tutor's agreement apart from the reason.
  const agreement =
    event.tutorAgreement && event.tutorAgreement !== event.reason
      ? event.tutorAgreement
      : null;
  return (
    <li className="space-y-1 px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">
          {event.learnerName ? `${label} for ${event.learnerName}` : label}
        </p>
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
      {agreement ? (
        <p className="text-sm text-muted-foreground">Agreement with tutor: {agreement}</p>
      ) : null}
    </li>
  );
}

/** Who pays for one student, how, and since when. */
function EnrollmentLine({ student }: { student: ClassroomStudentBillingVM }) {
  const { enrollment } = student;
  if (!enrollment)
    return <>Not in billing yet. Start it under Billing → Existing classrooms.</>;
  return (
    <>
      {[
        enrollment.familyName ?? 'Family',
        enrollment.subject,
        PAYMENT_OPTION_LABEL[enrollment.paymentOption],
        `billing since ${enrollment.billingStartDate}`,
      ]
        .filter(Boolean)
        .join(' · ')}
    </>
  );
}

function StatusBadge({ student }: { student: ClassroomStudentBillingVM }) {
  const status = student.enrollment?.status;
  return (
    <Badge
      variant={status === 'active' ? 'secondary' : 'outline'}
      className="font-normal"
    >
      {status ? ENROLLMENT_STATUS_LABEL[status] : 'Not in billing'}
    </Badge>
  );
}

/**
 * Billing staff, on a classroom's admin page (ADR-042): what the tutor is paid and
 * the family pays here, who pays for each student, and every audited change. In a
 * group class each student can also have their own prices.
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

  const save = async (input: ClassPricesInput, learnerProfileId?: string) => {
    const saved = await run(
      () => client.setClassroomPrices(classroomId, { ...input, learnerProfileId }),
      {
        fallback: 'Could not save the prices.',
        done: (result) => `Saved. ${rateStartMessage(input.effectiveFrom, result)}`,
      },
    );
    if (saved) {
      setEditing(null);
      await load();
    }
  };

  const usual = billing?.hourlyPrice ?? null;
  const students = billing?.students ?? [];
  const billed = students.filter((student) => student.enrollment?.status === 'active');
  const tutorPay = rates ? classTutorPay(rates, billing?.subjectRate ?? null) : null;
  const familyPrice = ownPrice(rates?.familyPrice, 'Set for this class', {
    minor: usual?.familyMinor ?? null,
    label: 'Usual price',
  });
  const classPay = tutorPay?.own?.amountMinor ?? tutorPay?.fallbackMinor ?? null;
  const rowProps = (key: string) => ({
    rateCurrency,
    billingCurrency,
    baseMinutes: billing?.baseMinutes ?? null,
    exchangeRate: usual?.rate,
    busy,
    editing: editing === key,
    onToggle: () => {
      setFormError('');
      setEditing(editing === key ? null : key);
    },
    onError: setFormError,
  });

  return (
    <section className="space-y-6" aria-label="Classroom billing">
      <RateNotice>
        {canEdit
          ? 'Prices apply to lessons from their start date and are recorded in the history below.'
          : 'Your role can see this classroom’s billing but not change it.'}
      </RateNotice>
      <ActionStatus error={error || formError} notice={notice} />

      {billing && !billing.priceable ? (
        <RateNotice>
          Only active classrooms have their own prices. This one uses its tutor’s and
          subject’s prices.
        </RateNotice>
      ) : null}
      {billing?.priceable && !billing.tutor ? (
        <RateNotice>Add a tutor to this classroom to set its prices.</RateNotice>
      ) : null}

      {billing && rates && tutorPay ? (
        <RateSection
          icon={HandCoins}
          title="Prices for this class"
          description={
            billing.group
              ? 'Each student’s family pays the family price. The tutor’s pay is for the whole class, split between the students in billing. A student can have their own prices below.'
              : 'What the tutor is paid and the family pays in this class. Without a price here, the tutor’s, subject’s or academy’s applies.'
          }
        >
          <ClassPricesRow
            id={classroomId}
            title={billing.tutor?.name ?? 'Tutor'}
            detail={
              rates.inBilling
                ? rates.subject
                : 'These prices apply once the class is in billing.'
            }
            tutorPay={tutorPay}
            familyPrice={familyPrice}
            pendingRate={rates.pendingRate}
            familyCount={Math.max(1, billed.length)}
            canEdit={canEdit && billing.priceable}
            onSubmit={(input) => void save(input)}
            {...rowProps('class')}
          />
        </RateSection>
      ) : null}

      <RateSection
        icon={Users}
        title={billing?.group ? 'Students' : 'Student'}
        description="Who pays for each student and how."
        count={billing?.group ? students.length : undefined}
        empty={
          billing && !students.length
            ? {
                title: 'No students yet',
                description: 'Add a student to this classroom to start billing.',
              }
            : null
        }
      >
        {students.map((student) => {
          const title = student.learnerName ?? 'Student';
          const own = billing?.group && rates;
          return own ? (
            <ClassPricesRow
              key={student.learnerProfileId}
              id={student.learnerProfileId}
              title={title}
              badge={<StatusBadge student={student} />}
              detail={<EnrollmentLine student={student} />}
              tutorPay={ownPrice(student.tutorPay, 'Set for this student', {
                minor:
                  classPay === null
                    ? null
                    : Math.round(classPay / Math.max(1, billed.length)),
                label: billed.length > 1 ? 'Share of the class' : 'Class rate',
              })}
              familyPrice={ownPrice(student.familyPrice, 'Set for this student', {
                minor: familyPrice.own?.amountMinor ?? familyPrice.fallbackMinor,
                label: familyPrice.own ? 'Class price' : 'Usual price',
              })}
              canEdit={
                canEdit &&
                Boolean(billing?.priceable) &&
                student.enrollment?.status !== 'withdrawn'
              }
              onSubmit={(input) => void save(input, student.learnerProfileId)}
              {...rowProps(student.learnerProfileId)}
            />
          ) : (
            <li key={student.learnerProfileId} className="space-y-1 px-4 py-4 sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium">{title}</p>
                <StatusBadge student={student} />
              </div>
              <p className="text-sm text-muted-foreground">
                <EnrollmentLine student={student} />
              </p>
            </li>
          );
        })}
      </RateSection>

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
