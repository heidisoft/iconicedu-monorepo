'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { rateStartMessage } from '@iconicedu/shared-types';
import type {
  TutorClassroomRateVM,
  TutorPricingWithBoundsVM,
  TutorRateBoundsVM,
  TutorSubjectRateVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Checkbox, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminNativeSelect,
  AdminToggleField,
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
import { BookOpen, Pencil, School } from 'lucide-react';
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

function BookingTermsRow({
  subject,
  currency,
  canEdit,
  busy,
  editing,
  trialsRetired,
  onToggle,
  onSubmit,
}: {
  subject: TutorSubjectRateVM;
  currency: string;
  canEdit: boolean;
  busy: boolean;
  editing: boolean;
  trialsRetired: boolean;
  onToggle: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const configuredTerms = subject.bookingTerms;
  const terms = configuredTerms ?? {
    paymentOption: 'lesson_credit' as const,
    trialEnabled: false,
    trialPriceMinor: null,
    introductoryOffer: 'none' as const,
    effectiveFrom: today(),
    inherited: true,
  };
  const [trialEnabled, setTrialEnabled] = useState(terms.trialEnabled);
  const formId = `booking-terms-form-${subject.subjectId}`;
  const source = !configuredTerms
    ? 'No academy terms'
    : terms.inherited
      ? 'Academy default'
      : "Tutor's terms";
  const payment =
    terms.paymentOption === 'pay_after' ? 'Postpaid monthly' : 'Prepaid credit';
  const trial = !terms.trialEnabled
    ? 'No trial'
    : terms.trialPriceMinor === null || terms.trialPriceMinor === 0
      ? 'Free trial'
      : `${formatMinor(terms.trialPriceMinor, currency)} trial`;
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
            {payment} · {trialsRetired ? null : `${trial} · `}
            {introductory} · effective {terms.effectiveFrom}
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
            {trialsRetired ? null : (
              <AdminToggleField
                id={`trial-enabled-${subject.subjectId}`}
                label="Offer one trial lesson"
                description="Families can use this once before regular lessons."
                className="self-center"
              >
                <Checkbox
                  id={`trial-enabled-${subject.subjectId}`}
                  name="trialEnabled"
                  checked={trialEnabled}
                  onCheckedChange={(checked) => setTrialEnabled(checked === true)}
                />
              </AdminToggleField>
            )}
            <AdminField
              id={`introductory-offer-${subject.subjectId}`}
              label="Introductory offer"
              description={
                trialsRetired
                  ? 'Once per learner and subject, on prepaid or pay-after.'
                  : 'Once per learner and subject, on prepaid or pay-after. Replaces trials, so turn trials off to offer it.'
              }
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
            {trialsRetired ? null : (
              <AdminField
                id={`trial-price-${subject.subjectId}`}
                label={`Trial price (${currency})`}
                description={trialEnabled ? 'Leave empty for a free trial.' : undefined}
              >
                <Input
                  id={`trial-price-${subject.subjectId}`}
                  name="trialPrice"
                  inputMode="decimal"
                  placeholder="Free"
                  defaultValue={
                    terms.trialPriceMinor === null
                      ? ''
                      : (terms.trialPriceMinor / 100).toFixed(2)
                  }
                  disabled={!trialEnabled}
                />
              </AdminField>
            )}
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
  trialsRetired = false,
}: {
  orgId: string;
  tutorProfileId: string;
  api?: TutorRatesAdminApi;
  /** Setting rates needs `billing.settings`; without it the rates are read-only. */
  canEdit?: boolean;
  /** ADR-017: introductory offers are on, so new trials are not offered. */
  trialsRetired?: boolean;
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
  const subjectRates = new Map(
    pricing?.subjects.map((subject) => [subject.subjectId, subject]) ?? [],
  );

  const readForm = (
    event: FormEvent<HTMLFormElement>,
    bounds: TutorRateBoundsVM | null,
  ) => {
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
    if (bounds && (amount < bounds.minimumMinor || amount > bounds.maximumMinor)) {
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
    const trialEnabled = data.get('trialEnabled') === 'on';
    const rawTrialPrice = String(data.get('trialPrice') ?? '').trim();
    const trialPriceMinor = rawTrialPrice
      ? parseMajorToMinor(rawTrialPrice, pricing.currency)
      : undefined;
    if (rawTrialPrice && trialPriceMinor === null) {
      setFormError('Enter the trial price as an amount, like 20.00.');
      return;
    }
    setFormError('');
    void save(
      () =>
        client.setBookingTerms(tutorProfileId, {
          subjectId: subject.subjectId,
          effectiveFrom,
          paymentOption: String(data.get('paymentOption')) as
            | 'lesson_credit'
            | 'pay_after',
          trialEnabled,
          introductoryOffer: String(data.get('introductoryOffer')) as
            | 'none'
            | 'first_recurring_lesson_free'
            | 'first_week_free',
          ...(trialEnabled && typeof trialPriceMinor === 'number'
            ? { trialPriceMinor }
            : {}),
          reason,
        }),
      effectiveFrom,
    );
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
        description={`Choose how families pay${trialsRetired ? ' and the introductory offer' : ' and whether this tutor offers a trial'} for each subject. Academy class-offering terms apply until you save a tutor-specific version.`}
        count={pricing?.subjects.length}
      >
        {pricing?.subjects.map((subject) => (
          <BookingTermsRow
            key={`terms-${subject.subjectId}-${subject.bookingTerms?.effectiveFrom ?? 'none'}`}
            subject={subject}
            currency={pricing.currency}
            canEdit={canEdit}
            busy={busy}
            trialsRetired={trialsRetired}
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
