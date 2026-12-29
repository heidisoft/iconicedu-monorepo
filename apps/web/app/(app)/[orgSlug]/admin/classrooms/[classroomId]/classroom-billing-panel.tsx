'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, HandCoins, History, Users } from 'lucide-react';
import { describeGrades, rateStartMessage } from '@iconicedu/shared-types';
import type {
  ClassroomBillingAuditEventVM,
  ClassroomBillingVM,
  ClassroomStudentBillingVM,
  SwitchPaymentOptionPayload,
} from '@iconicedu/shared-types';
import { Badge } from '@iconicedu/ui-web';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  billingOperationsApi,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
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
import { JoinPaymentForms } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/join-payment-forms';
import { LessonChangesPanel } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/lesson-changes-panel';
import { RateNotice, RateSection } from '@iconicedu/web/components/rates/rate-list';
import {
  ClassPricesRow,
  classTutorPay,
  ownPrice,
  PAY_SOURCE_LABEL,
  PRICE_SOURCE_LABEL,
  type ClassFamilyPrice,
  type ClassPrice,
  type ClassPricesInput,
} from '@iconicedu/web/components/rates/class-prices';
import { classStudents } from './class-students';
import { PAYMENT_OPTION_LABEL, PaymentOptionRow } from './payment-option-row';

function today() {
  return new Date().toISOString().slice(0, 10);
}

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
  const grade = student.gradeId ? describeGrades([student.gradeId]) : 'No grade';
  if (!enrollment)
    return (
      <>{grade} · Not in billing yet. Start it under Billing → Existing classrooms.</>
    );
  return (
    <>
      {[
        enrollment.familyName ?? 'Family',
        enrollment.subject,
        grade,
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

/** One hour with a student: the exchange rate, what the academy keeps and the usual price. */
function StudentMoneyLine({ student }: { student: ClassroomStudentBillingVM }) {
  const { hourlyPrice: hour, billingCurrency, usualHourlyMinor: usual } = student;
  if (!billingCurrency || student.hourlyPrice === undefined) return null;
  if (!hour)
    return (
      <>This hour can’t be priced yet. Check the tutor’s rate and the exchange rate.</>
    );
  const money = (minor: number) => formatMinor(minor, billingCurrency);
  return (
    <>
      <span className={hour.marginMinor < 0 ? 'text-warning' : undefined}>
        {hour.marginMinor < 0
          ? `The academy loses ${money(-hour.marginMinor)} an hour.`
          : `The academy keeps ${money(hour.marginMinor)} an hour.`}
      </span>
      {hour.payCurrency && hour.rate
        ? ` ${hour.rate} ${hour.payCurrency} to 1 ${billingCurrency}${hour.rateEstimated ? ', estimated until this month’s rate is locked' : ''}.`
        : ''}
      {typeof usual === 'number' && usual !== hour.familyMinor
        ? ` The usual price is now ${money(usual)}.`
        : ''}
    </>
  );
}

/** What the family pays when the student (or their class) has no price of its own. */
function withoutOwnPrice(student: ClassroomStudentBillingVM) {
  const { hourlyPrice: hour, agreedHourlyMinor, usualHourlyMinor } = student;
  if (typeof agreedHourlyMinor === 'number')
    return { minor: agreedHourlyMinor, label: PRICE_SOURCE_LABEL.agreed_family_price };
  if (
    hour &&
    hour.source !== 'student_family_price' &&
    hour.source !== 'classroom_family_price'
  )
    return { minor: hour.familyMinor, label: PRICE_SOURCE_LABEL[hour.source] };
  return { minor: usualHourlyMinor ?? null, label: 'Usual price' };
}

/**
 * Billing staff, on a classroom's admin page (ADR-042): what the tutor is paid and
 * the family pays here, how each family pays, changes to lessons and the class, and
 * every audited change. In a
 * group class each student can also have their own prices.
 */
export function ClassroomBillingPanel({
  orgId,
  classroomId,
  canEdit,
  canSwitch = false,
  api,
  ops,
}: {
  orgId: string;
  classroomId: string;
  /** Changing prices needs `billing.settings`; without it the tab is read-only. */
  canEdit: boolean;
  /** How families pay, and changes to lessons or the class, need `billing.operate`. */
  canSwitch?: boolean;
  api?: TutorRatesAdminApi;
  ops?: BillingOperationsApi;
}) {
  const client = useMemo(
    () =>
      api ?? tutorRatesAdminApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
  );
  const operations = useMemo(
    () =>
      ops ?? billingOperationsApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [ops, orgId],
  );
  const router = useRouter();
  const [billing, setBilling] = useState<ClassroomBillingVM>();
  const [editing, setEditing] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const { busy, error, notice, run, clear } = useStaffAction();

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

  const switchOption = async (
    enrollmentId: string,
    input: SwitchPaymentOptionPayload,
  ) => {
    const switched = await run(() => operations.switchOption(enrollmentId, input), {
      fallback: 'Could not change how this class is paid.',
      done: `${PAYMENT_OPTION_LABEL[input.toOption]} from ${input.effectiveFrom}. The family has been told.`,
    });
    if (switched) {
      setEditing(null);
      await load();
    }
  };

  const students = billing?.students ?? [];
  const current = students.filter(
    (student) => student.enrollment?.status !== 'withdrawn',
  );
  const enrolled = current.flatMap(({ enrollment, learnerName }) =>
    enrollment ? [{ enrollment, title: learnerName ?? 'Student' }] : [],
  );
  const inBilling = billing ? classStudents(billing) : [];
  const prepaid = inBilling.filter(
    (student) => student.prepaid && student.status !== 'withdrawn',
  );
  const billed = students.filter((student) => student.enrollment?.status === 'active');
  const only = billing && !billing.group ? (current[0] ?? students[0]) : undefined;
  const fromElsewhere =
    only?.tutorHourly &&
    only.tutorHourly.source !== 'classroom' &&
    only.tutorHourly.source !== 'student'
      ? only.tutorHourly
      : null;
  // A group's tutor earns each student's share (ADR-043 §6).
  const shares = billed.map((student) => student.tutorHourly?.amountMinor ?? null);
  const ofGroup =
    billing?.group && shares.length && !shares.includes(null)
      ? shares.reduce<number>((sum, share) => sum + (share ?? 0), 0)
      : null;
  const elsewhereMinor = fromElsewhere?.amountMinor ?? ofGroup;
  const tutorPay = rates
    ? classTutorPay(
        rates,
        elsewhereMinor === null
          ? (billing?.subjectRate ?? null)
          : { amountMinor: elsewhereMinor, effectiveFrom: billing!.asOf },
        fromElsewhere
          ? PAY_SOURCE_LABEL[fromElsewhere.source]
          : ofGroup === null
            ? 'Usual rate'
            : 'All students together',
      )
    : null;

  /** The class's price for each currency its families pay in (ADR-043 §5). */
  const familyPrices: ClassFamilyPrice[] | undefined = billing?.familyPrices?.map(
    ({ currency, price }) => {
      const paying = current.filter((student) => student.billingCurrency === currency);
      const without = paying.map(withoutOwnPrice);
      const same = without.every(({ minor }) => minor === without[0]?.minor);
      const usual = paying.map((student) => student.usualHourlyMinor ?? null);
      return {
        currency,
        price: ownPrice(price, 'Set for this class', {
          minor: without.length
            ? same
              ? without[0]!.minor
              : null
            : (billing.hourlyPrice?.familyMinor ?? null),
          label: without[0]?.label ?? 'Usual price',
        }),
        count: Math.max(
          1,
          billed.filter((student) => student.billingCurrency === currency).length,
        ),
        usualMinor: usual.every((minor) => minor === usual[0]) ? usual[0] : null,
        exchangeRate: (paying[0]?.hourlyPrice ?? billing.hourlyPrice)?.rate,
      };
    },
  );

  const studentPay = (student: ClassroomStudentBillingVM): ClassPrice => {
    const hourly = student.tutorHourly;
    return ownPrice(student.tutorPay, 'Set for this student', {
      minor: hourly && hourly.source !== 'student' ? hourly.amountMinor : null,
      label:
        billed.length > 1
          ? 'Share of the class'
          : hourly
            ? PAY_SOURCE_LABEL[hourly.source]
            : 'Usual rate',
    });
  };
  const studentPrice = (
    student: ClassroomStudentBillingVM,
  ): ClassFamilyPrice[] | undefined => {
    const currency = student.billingCurrency;
    if (!student.familyPrice || !currency) return undefined;
    const ofClass = familyPrices?.find((entry) => entry.currency === currency)?.price.own;
    return [
      {
        currency,
        price: ownPrice(
          student.familyPrice,
          'Set for this student',
          ofClass
            ? { minor: ofClass.amountMinor, label: 'Class price' }
            : withoutOwnPrice(student),
        ),
        usualMinor: student.usualHourlyMinor,
        exchangeRate: student.hourlyPrice?.rate,
      },
    ];
  };
  const rowProps = (key: string) => ({
    rateCurrency,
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
          : canSwitch
            ? 'Your role can change lessons and how families pay here, but not the prices.'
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
              ? 'A price here replaces every family’s own price. The tutor’s pay is for the whole class, split between the students in billing. A student can have their own prices below.'
              : 'What the tutor is paid and the family pays for an hour in this class. The family’s price stays as agreed at booking until you change it here.'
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
            familyPrices={familyPrices}
            summary={only ? <StudentMoneyLine student={only} /> : null}
            pendingRate={rates.pendingRate}
            canEdit={canEdit && billing.priceable}
            onSubmit={(input) => void save(input)}
            {...rowProps('class')}
          />
        </RateSection>
      ) : null}

      {enrolled.length ? (
        <RateSection
          icon={CalendarClock}
          title="Prepaid or postpaid"
          description="When the family pays for this class. A change here affects only this class."
        >
          {enrolled.map(({ enrollment, title }) => (
            <PaymentOptionRow
              key={enrollment.id}
              title={title}
              enrollment={enrollment}
              ops={operations}
              canSwitch={canSwitch}
              busy={busy}
              editing={editing === enrollment.id}
              onToggle={() => {
                clear();
                setFormError('');
                setEditing(editing === enrollment.id ? null : enrollment.id);
              }}
              onSubmit={(input) => void switchOption(enrollment.id, input)}
            />
          ))}
        </RateSection>
      ) : null}
      {canSwitch && prepaid.length ? (
        <JoinPaymentForms
          ops={operations}
          students={prepaid}
          onSaved={() => void load()}
        />
      ) : null}
      {canSwitch && inBilling.length ? (
        <LessonChangesPanel
          ops={operations}
          students={inBilling}
          onChanged={() => {
            void load();
            // The editor's other tabs show the class's tutor and schedule.
            router.refresh();
          }}
        />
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
              tutorPay={studentPay(student)}
              familyPrices={studentPrice(student)}
              summary={<StudentMoneyLine student={student} />}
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
