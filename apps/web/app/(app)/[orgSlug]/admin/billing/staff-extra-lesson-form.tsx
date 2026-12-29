'use client';

import { useId, useState, type FormEvent } from 'react';
import {
  OFFER_COPY,
  type BillingLookupsVM,
  type ExtraLessonOptionsVM,
  type ExtraLessonResultVM,
} from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminNativeSelect,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import {
  operationKey,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { EnrollmentField, type ClassStudent } from './enrollment-field';
import type { useStaffAction } from './use-staff-action';

type Run = ReturnType<typeof useStaffAction>['run'];

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });

/** What staff read once the lesson is booked: how it is paid. */
export function staffExtraLessonBookedText(result: ExtraLessonResultVM) {
  const money = (minor: number) => formatMinor(minor, result.currency);
  const when = timeLabel(result.startAt);
  if (result.paymentOption === 'pay_after')
    return `Extra lesson booked for ${when}. It is billed with the month; the family and the tutor are told.`;
  if (result.reservedMinor > 0)
    return `Extra lesson booked for ${when}. ${money(result.reservedMinor)} of the family’s credit is set aside; the family and the tutor are told.`;
  return `Extra lesson booked for ${when}. The family’s credit doesn’t cover it, so the next top-up asks for ${money(result.toPayMinor)}; the family and the tutor are told.`;
}

/**
 * ADR-025: staff book one more lesson on a weekly class for the family. The
 * times are the tutor's open hours, without the family's notice period.
 */
export function StaffExtraLessonForm({
  ops,
  students,
  lookups,
  busy,
  run,
  onBooked,
}: {
  ops: BillingOperationsApi;
  students?: ClassStudent[];
  lookups: BillingLookupsVM | null;
  busy: boolean;
  run: Run;
  onBooked?: () => void;
}) {
  const fid = useId();
  const [chosen, setChosen] = useState('');
  const enrollmentId = students?.length === 1 ? students[0]!.enrollmentId : chosen;
  const [loaded, setLoaded] = useState<{
    enrollmentId: string;
    data: ExtraLessonOptionsVM;
  }>();
  const [startAt, setStartAt] = useState('');
  const [reason, setReason] = useState('');
  const data = loaded?.enrollmentId === enrollmentId ? loaded.data : undefined;

  async function findTimes() {
    if (!enrollmentId) return;
    setStartAt('');
    const result = await run(() => ops.extraLessonOptions(enrollmentId), {
      fallback: 'Could not load times.',
    });
    if (result) setLoaded({ enrollmentId, data: result });
  }

  async function book(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !startAt) return;
    const result = await run(
      () =>
        ops.bookExtraLesson(enrollmentId, {
          startAt,
          reason: reason.trim(),
          operationKey: operationKey('extra-lesson'),
        }),
      {
        fallback: 'Could not book the lesson. Choose another time.',
        done: staffExtraLessonBookedText,
      },
    );
    if (result) {
      setLoaded(undefined);
      setStartAt('');
      setReason('');
      onBooked?.();
    }
  }

  return (
    <form
      aria-label="Book an extra lesson"
      className={adminFieldRowClass}
      onSubmit={(event) => void book(event)}
    >
      <EnrollmentField
        id={`${fid}-enrollmentId`}
        students={students}
        lookups={lookups}
        value={chosen}
        onChange={setChosen}
      />
      <Button
        type="button"
        variant="outline"
        disabled={busy || !enrollmentId}
        onClick={() => void findTimes()}
      >
        Find times
      </Button>
      {data?.unavailable ? (
        <p className="text-sm text-muted-foreground">
          {OFFER_COPY.extraLessonUnavailable[data.unavailable]}
        </p>
      ) : null}
      {data && !data.unavailable && data.options.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          The tutor has no open times in the next four weeks.
        </p>
      ) : null}
      {data && !data.unavailable && data.options.length > 0 ? (
        <>
          <AdminField
            id={`${fid}-startAt`}
            label={`Time (${data.durationMinutes} minutes, your time)`}
            required
          >
            <AdminNativeSelect
              id={`${fid}-startAt`}
              name="startAt"
              required
              value={startAt}
              onChange={(event) => setStartAt(event.target.value)}
            >
              <option value="" disabled>
                Choose…
              </option>
              {data.options.map((option) => (
                <option key={option.startAt} value={option.startAt}>
                  {timeLabel(option.startAt)}
                </option>
              ))}
            </AdminNativeSelect>
          </AdminField>
          {data.monthlyOffer ? (
            <p className="text-sm text-muted-foreground">
              {OFFER_COPY.extraLessonMonthly(data.monthlyOffer)}
            </p>
          ) : null}
          <AdminField id={`${fid}-reason`} label="Reason" required>
            <Input
              id={`${fid}-reason`}
              name="reason"
              required
              minLength={3}
              maxLength={1000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </AdminField>
          <AdminSubmitButton pending={busy} variant="outline">
            Book extra lesson
          </AdminSubmitButton>
        </>
      ) : null}
    </form>
  );
}
