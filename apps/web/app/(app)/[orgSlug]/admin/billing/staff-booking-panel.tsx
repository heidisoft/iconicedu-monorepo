'use client';

import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';

import { useState, useId, type FormEvent } from 'react';
import type {
  BookingHoldVM,
  WeeklySlotSearchVM,
  WeeklySlotVM,
} from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminNativeSelect,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import {
  LookupSelect,
  lookupOptions,
  useBillingLookups,
} from '@iconicedu/web/components/admin/lookup-select';
import { timezoneOptionsWith } from '@iconicedu/web/components/admin/option-lists';
import {
  operationKey,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  lessonDateLabel,
  weekStartOf,
  weeklyLabel,
} from '@iconicedu/web/lib/booking/booking.api';
import { ActionStatus, useStaffAction } from './use-staff-action';

type Search = {
  billingFamilyId: string;
  learnerProfileId: string;
  subjectId: string;
  displayTimezone: string;
};

function field(event: FormEvent<HTMLFormElement>, name: string) {
  return String(new FormData(event.currentTarget).get(name) ?? '').trim();
}

/**
 * TASK-033: staff book on a family's behalf (for example during a phone call).
 * Staff hold a time, then either send the family a link to pay, or record the
 * guardian's agreement to the pay-after terms. Card details are never taken
 * over the phone here (DEP-010).
 */
export function StaffBookingPanel({ ops }: { ops: BillingOperationsApi }) {
  const fid = useId();
  const [search, setSearch] = useState<Search>();
  const [results, setResults] = useState<WeeklySlotSearchVM>();
  const [hold, setHold] = useState<BookingHoldVM>();
  const { busy, error, notice, run } = useStaffAction();
  const selectedPurchase = hold?.firstPurchaseOptions.find(
    (option) => option.option === hold.selectedFirstPurchase,
  );
  const coveredByCredit = selectedPurchase?.chargeTodayMinor === 0;
  const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const lookups = useBillingLookups(ops);
  const [familyId, setFamilyId] = useState('');
  // Guardians of the family being booked for: chosen at search, else the form's.
  const guardianOptions = lookupOptions.guardians(
    lookups,
    search?.billingFamilyId ?? familyId,
  );

  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = {
      billingFamilyId: field(event, 'billingFamilyId'),
      learnerProfileId: field(event, 'learnerProfileId'),
      subjectId: field(event, 'subjectId'),
      displayTimezone: field(event, 'displayTimezone') || browserTimezone,
    };
    const weekStart = field(event, 'weekStart') || weekStartOf(new Date());
    setHold(undefined);
    const result = await run(
      () =>
        ops.searchSlotsForFamily({
          learnerProfileId: next.learnerProfileId,
          subjectId: next.subjectId,
          weekStart,
          displayTimezone: next.displayTimezone,
          tutorProfileId: field(event, 'tutorProfileId') || undefined,
        }),
      { fallback: 'Could not search for times.' },
    );
    setSearch(next);
    setResults(result);
  }

  async function holdSlot(slot: WeeklySlotVM) {
    if (!search) return;
    const result = await run(
      () =>
        ops.holdForFamily({
          operationKey: operationKey('staff-hold'),
          billingFamilyId: search.billingFamilyId,
          learnerProfileId: search.learnerProfileId,
          subjectId: search.subjectId,
          tutorProfileId: slot.tutor.profileId,
          firstLessonAt: slot.lessons[0]!.startAt,
          quoteVersion: slot.quoteVersion,
        }),
      {
        fallback: 'Could not hold this time. It may have just been taken.',
        done: 'Time held for the family.',
      },
    );
    if (result) setHold(result);
  }

  async function sendRequest() {
    if (!hold) return;
    await run(() => ops.sendPaymentRequest(hold.holdId), {
      fallback: 'Could not send the payment request.',
      done: (sent) =>
        `Payment link sent to the family's billing guardians. The hold ends ${new Date(sent.expiresAt).toLocaleString()}.`,
    });
  }

  async function confirmPayAfter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hold?.payAfterTerms) return;
    const terms = hold.payAfterTerms;
    const result = await run(
      () =>
        ops.confirmPayAfterForFamily(hold.holdId, {
          termsVersion: terms.version,
          payingGuardianAccountId: field(event, 'payingGuardianAccountId'),
          consentNote: field(event, 'consentNote'),
        }),
      {
        fallback: 'Could not confirm the booking.',
        done: 'Booking confirmed on pay-after terms. The guardian’s agreement is recorded.',
      },
    );
    if (result) setHold(result);
  }

  async function confirmWithCredit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hold) return;
    const result = await run(
      () =>
        ops.confirmWithCreditForFamily(hold.holdId, {
          payingGuardianAccountId: field(event, 'payingGuardianAccountId'),
        }),
      {
        fallback:
          'Could not book from the family’s credit. Their balance may have changed.',
        done: 'Booked from the family’s credit. The classroom is being set up.',
      },
    );
    if (result) setHold(result);
  }

  async function release() {
    if (!hold) return;
    const result = await run(() => ops.releaseHoldForFamily(hold.holdId), {
      fallback: 'Could not release the hold.',
      done: 'Hold released.',
    });
    if (result) setHold(result);
  }

  return (
    <section aria-labelledby="staff-booking-heading" className="space-y-4">
      <h2 id="staff-booking-heading" className="text-base font-semibold tracking-tight">
        Book for a family
      </h2>
      <p className="text-sm text-muted-foreground">
        Hold a time, then send the family a link to pay, or record their agreement to pay
        after lessons. Phone card payments are not taken here.
      </p>
      <form className={adminFieldRowClass} onSubmit={(e) => void find(e)}>
        <LookupSelect
          id={`${fid}-find-billingFamilyId`}
          name="billingFamilyId"
          label="Family"
          required
          options={lookupOptions.families(lookups)}
          value={familyId}
          onChange={setFamilyId}
        />
        <LookupSelect
          key={familyId}
          id={`${fid}-find-learnerProfileId`}
          name="learnerProfileId"
          label="Learner"
          required
          options={lookupOptions.learners(lookups, familyId)}
        />
        <LookupSelect
          id={`${fid}-find-subjectId`}
          name="subjectId"
          label="Subject"
          required
          options={lookupOptions.subjects(lookups)}
        />
        <LookupSelect
          id={`${fid}-find-tutorProfileId`}
          name="tutorProfileId"
          label="Tutor (optional)"
          options={lookupOptions.tutors(lookups)}
        />
        <AdminField id={`${fid}-find-weekStart`} label="Week of">
          <Input id={`${fid}-find-weekStart`} type="date" name="weekStart" />
        </AdminField>
        <AdminField
          id={`${fid}-find-displayTimezone`}
          label={<>Family&apos;s timezone</>}
        >
          <AdminNativeSelect
            id={`${fid}-find-displayTimezone`}
            name="displayTimezone"
            defaultValue={browserTimezone}
          >
            {timezoneOptionsWith(browserTimezone).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </AdminNativeSelect>
        </AdminField>
        <AdminSubmitButton pending={busy}>Find times</AdminSubmitButton>
      </form>
      <ActionStatus error={error} notice={notice} />

      {results?.status === 'grade_required' && (
        <p>
          The learner needs a grade before times can be shown. Ask the family to add it.
        </p>
      )}
      {results?.status === 'not_offered' && <p>This subject is not open for booking.</p>}
      {results?.status === 'ready' && !hold && (
        <ul className={ADMIN_LIST_CLASS}>
          {results.slots.length === 0 && <li>No times are free this week.</li>}
          {results.slots.map((slot) => (
            <li
              key={`${slot.tutor.profileId}:${slot.lessons[0]?.startAt}`}
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-4"
            >
              <span>
                {slot.tutor.displayName} ·{' '}
                {weeklyLabel(slot.displayWeekday, slot.displayLocalTime)} · first{' '}
                {slot.lessons[0]
                  ? lessonDateLabel(slot.lessons[0].startAt, results.displayTimezone)
                  : ''}{' '}
                · {formatMinor(slot.firstLessonPriceMinor, slot.currency)}
              </span>
              <Button
                type="button"
                size="sm"
                disabled={busy || !slot.lessons.length}
                onClick={() => void holdSlot(slot)}
              >
                Hold
              </Button>
            </li>
          ))}
        </ul>
      )}

      {hold && (
        <div className="space-y-3 rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5">
          <p>
            Hold {hold.status} · ends {new Date(hold.expiresAt).toLocaleString()} ·{' '}
            {hold.lessons.length} lesson(s) quoted
          </p>
          {hold.status === 'held' &&
            hold.paymentOption === 'lesson_credit' &&
            !coveredByCredit && (
              <Button type="button" disabled={busy} onClick={() => void sendRequest()}>
                Send payment link to the family
              </Button>
            )}
          {hold.status === 'held' &&
            hold.paymentOption === 'lesson_credit' &&
            coveredByCredit &&
            selectedPurchase && (
              <form
                className={adminFieldRowClass}
                onSubmit={(e) => void confirmWithCredit(e)}
              >
                <p className="w-full text-sm">
                  Nothing to pay today: the family&apos;s credit of{' '}
                  {formatMinor(
                    selectedPurchase.availableCreditAppliedMinor,
                    hold.currency,
                  )}{' '}
                  covers {selectedPurchase.lessonCount} lesson(s).
                </p>
                <LookupSelect
                  id={`${fid}-confirmWithCredit-payingGuardianAccountId`}
                  name="payingGuardianAccountId"
                  label="Paying guardian"
                  required
                  options={guardianOptions}
                />
                <AdminSubmitButton pending={busy}>
                  Book from the family&apos;s credit
                </AdminSubmitButton>
              </form>
            )}
          {hold.classroom?.status === 'ready' && (
            <p className="text-sm">
              The classroom is ready and the family has been welcomed.
            </p>
          )}
          {hold.status === 'held' &&
            hold.paymentOption === 'pay_after' &&
            hold.payAfterTerms && (
              <form
                className={adminFieldRowClass}
                onSubmit={(e) => void confirmPayAfter(e)}
              >
                <p className="w-full text-sm">
                  Read the pay-after terms (version {hold.payAfterTerms.version}) to the
                  guardian and record how they agreed.
                </p>
                <LookupSelect
                  id={`${fid}-confirmPayAfter-payingGuardianAccountId`}
                  name="payingGuardianAccountId"
                  label="Paying guardian"
                  required
                  options={guardianOptions}
                />
                <AdminField
                  id={`${fid}-confirmPayAfter-consentNote`}
                  label="How and when they agreed"
                  required
                >
                  <Input
                    id={`${fid}-confirmPayAfter-consentNote`}
                    name="consentNote"
                    required
                    minLength={3}
                    maxLength={1000}
                  />
                </AdminField>
                <AdminSubmitButton pending={busy}>Confirm booking</AdminSubmitButton>
              </form>
            )}
          {hold.status === 'held' && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void release()}
            >
              Release hold
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
