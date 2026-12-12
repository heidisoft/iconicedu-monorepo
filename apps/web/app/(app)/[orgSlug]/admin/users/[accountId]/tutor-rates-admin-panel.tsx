'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  TutorClassroomRateVM,
  TutorPricingWithBoundsVM,
} from '@iconicedu/shared-types';
import { Input } from '@iconicedu/ui-web';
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
import { BookOpen, School } from 'lucide-react';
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

  const bounds = pricing?.bounds ?? null;
  const money = (amount: number) =>
    pricing ? formatMinor(amount, pricing.currency) : '';
  const subjectRates = new Map(
    pricing?.subjects.map((subject) => [subject.subjectId, subject]) ?? [],
  );

  const readForm = (event: FormEvent<HTMLFormElement>, checkBounds: boolean) => {
    event.preventDefault();
    if (!pricing) return null;
    const data = new FormData(event.currentTarget);
    const amount = parseMajorToMinor(String(data.get('amount') ?? ''), pricing.currency);
    const effectiveFrom = String(data.get('effectiveFrom') ?? '');
    const reason = String(data.get('reason') ?? '').trim();
    const tutorAgreement = String(data.get('tutorAgreement') ?? '').trim();
    if (amount === null) {
      setFormError('Enter the rate as an amount, like 45.00.');
      return null;
    }
    if (
      checkBounds &&
      bounds &&
      (amount < bounds.minimumMinor || amount > bounds.maximumMinor)
    ) {
      setFormError(
        `Choose a rate from ${money(bounds.minimumMinor)} to ${money(bounds.maximumMinor)}.`,
      );
      return null;
    }
    setFormError('');
    return {
      currency: pricing.currency,
      amount,
      effectiveFrom,
      reason,
      tutorAgreement,
    };
  };

  const save = async (send: () => Promise<unknown>, effectiveFrom: string) => {
    const saved = await run(send, {
      fallback: 'Could not save the rate.',
      done: `Saved. It applies to lessons from ${effectiveFrom}.`,
    });
    if (saved) {
      setEditing(null);
      await load();
    }
  };

  const rowProps = (key: string) => ({
    money,
    currency: pricing?.currency ?? '',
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

  return (
    <section className="space-y-6" aria-label="Tutor rates">
      <RateNotice>
        {canEdit
          ? 'Changes you make here apply from their date without approval.'
          : 'Your role can see these rates but not change them.'}
        {bounds ? (
          <>
            {' '}
            Subject rates must be between{' '}
            <span className="font-medium text-foreground">
              {money(bounds.minimumMinor)} and {money(bounds.maximumMinor)}
            </span>
            .
          </>
        ) : null}
      </RateNotice>
      <ActionStatus error={error || formError} notice={notice} />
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
            extraFields={reasonField(`subject-${subject.subjectId}`)}
            {...rowProps(`subject:${subject.subjectId}`)}
            onSubmit={(event) => {
              const input = readForm(event, true);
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
                const input = readForm(event, false);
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
