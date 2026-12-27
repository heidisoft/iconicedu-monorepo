'use client';

import * as React from 'react';
import {
  formatCalendarDate,
  LATE_CANCEL_ALLOWANCE_COPY,
  LESSON_CHANGE_COPY,
  LESSON_REASON_MAX,
  OFFER_COPY,
  type FamilyMovePreviewVM,
  type FamilySkipPreviewVM,
  type MyLessonVM,
  type TutorRescheduleCheckVM,
} from '@iconicedu/shared-types';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Loader2,
  Textarea,
} from '@iconicedu/ui-web';
import type { familyBillingApi } from '@iconicedu/web/lib/billing/family-billing.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import type { LessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';
import {
  formatLessonMoment,
  formatLessonTime,
  groupByDay,
  lessonInstant,
} from '@iconicedu/web/lib/lessons/lesson-format';
import { useLessonTimeZone } from './lesson-timezone';

type FamilyBillingApi = ReturnType<typeof familyBillingApi>;

/** The calls a lesson change needs; tutor calls only where tutors change lessons. */
export type LessonChangeOps = Pick<
  FamilyBillingApi,
  | 'previewSkip'
  | 'confirmSkip'
  | 'previewMove'
  | 'rescheduleOptions'
  | 'confirmReschedule'
> &
  Partial<
    Pick<
      LessonsApi,
      | 'tutorRescheduleOptions'
      | 'tutorRescheduleCheck'
      | 'tutorCancel'
      | 'tutorReschedule'
    >
  >;

export type ChangeableLesson = Pick<
  MyLessonVM,
  | 'role'
  | 'familyId'
  | 'enrollmentId'
  | 'occurrenceKey'
  | 'startAt'
  | 'endAt'
  | 'classroomTitle'
  | 'learnerName'
  | 'freeAfterTutorMove'
> & {
  /** A forgiven late cancellation to rebook by this date (#370). */
  makeUpBy?: string;
};

export type LessonChangeMode = 'cancel' | 'reschedule' | 'makeup';

type Option = { startAt: string; endAt: string };

type Loaded =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'cancel'; preview?: FamilySkipPreviewVM }
  | { kind: 'reschedule'; options: Option[]; preview?: FamilyMovePreviewVM };

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

const REASON_MIN = 3;

/**
 * Cancel or reschedule one lesson, after showing what it means. A family sees
 * whether it is charged, may say why (ADR-041), and picks a time the tutor is free;
 * the classroom's tutor says why and is never charging the family for their own change.
 */
export function LessonChangeDialog({
  lesson,
  mode,
  ops,
  onOpenChange,
  onChanged,
  onMoveInstead,
}: {
  lesson: ChangeableLesson;
  mode: LessonChangeMode | null;
  ops: LessonChangeOps;
  onOpenChange: (open: boolean) => void;
  /** A family cancelling a lesson that can be moved is offered to move it instead. */
  onMoveInstead?: () => void;
  /** After the change is saved, with what to tell the person. */
  onChanged: (message: string) => void | Promise<void>;
}) {
  const open = mode !== null;
  const tutor = lesson.role === 'tutor';
  const tutorMoved = !tutor && !!lesson.freeAfterTutorMove;
  const timeZone = useLessonTimeZone();
  const [loaded, setLoaded] = React.useState<Loaded>({ kind: 'loading' });
  const [selected, setSelected] = React.useState<string | null>(null);
  const [outsideHours, setOutsideHours] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [failure, setFailure] = React.useState('');
  const [operationKey, setOperationKey] = React.useState('');

  React.useEffect(() => {
    if (!mode) return;
    let live = true;
    setLoaded({ kind: 'loading' });
    setSelected(null);
    setOutsideHours(false);
    setReason('');
    setFailure('');
    setOperationKey(crypto.randomUUID());
    const { familyId, enrollmentId, occurrenceKey } = lesson;
    const load = async (): Promise<Loaded> => {
      if (mode === 'cancel') {
        if (tutor) return { kind: 'cancel' };
        return {
          kind: 'cancel',
          preview: await ops.previewSkip(familyId, enrollmentId, occurrenceKey),
        };
      }
      if (tutor) {
        if (!ops.tutorRescheduleOptions)
          throw new Error('Rescheduling is not available.');
        return {
          kind: 'reschedule',
          options: await ops.tutorRescheduleOptions(enrollmentId, occurrenceKey),
        };
      }
      if (mode === 'makeup')
        return {
          kind: 'reschedule',
          options: await ops.rescheduleOptions(familyId, enrollmentId, occurrenceKey),
        };
      const [preview, options] = await Promise.all([
        ops.previewMove(familyId, enrollmentId, occurrenceKey),
        ops.rescheduleOptions(familyId, enrollmentId, occurrenceKey),
      ]);
      return { kind: 'reschedule', preview, options: preview.allowed ? options : [] };
    };
    load()
      .then((next) => live && setLoaded(next))
      .catch(
        (error: unknown) =>
          live &&
          setLoaded({
            kind: 'error',
            message: errorText(error, 'Could not load this lesson. Try again.'),
          }),
      );
    return () => {
      live = false;
    };
    // A dialog loads once per lesson and mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, lesson.enrollmentId, lesson.occurrenceKey]);

  const reasonOk = !tutor || reason.trim().length >= REASON_MIN;
  const canConfirm =
    !saving &&
    reasonOk &&
    (loaded.kind === 'cancel' || (loaded.kind === 'reschedule' && selected !== null));

  const select = React.useCallback((startAt: string | null, outside = false) => {
    setSelected(startAt);
    setOutsideHours(outside);
  }, []);

  const checkTime = ops.tutorRescheduleCheck;
  const check =
    tutor && checkTime
      ? (startAt: string) => checkTime(lesson.enrollmentId, lesson.occurrenceKey, startAt)
      : undefined;

  async function confirm() {
    if (!canConfirm) return;
    setSaving(true);
    setFailure('');
    try {
      const message = await save();
      await onChanged(message);
      onOpenChange(false);
    } catch (error) {
      setFailure(errorText(error, 'That did not work. Try again.'));
    } finally {
      setSaving(false);
    }
  }

  async function save(): Promise<string> {
    const { familyId, enrollmentId, occurrenceKey } = lesson;
    if (loaded.kind === 'cancel') {
      if (tutor) {
        if (!ops.tutorCancel) throw new Error('Cancelling is not available.');
        await ops.tutorCancel(enrollmentId, {
          occurrenceKey,
          reason: reason.trim(),
          operationKey,
        });
        return 'Lesson cancelled. The family has been told.';
      }
      const preview = loaded.preview!;
      const result = await ops.confirmSkip(familyId, enrollmentId, {
        occurrenceKey,
        operationKey,
        expectedBillable: preview.billable,
        expectedUsesAllowance: preview.coveredByAllowance,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      if (result.billingStatus === 'failed')
        return 'Lesson cancelled. Billing is still updating.';
      if (result.creditReturnedMinor)
        return `${formatMinor(result.creditReturnedMinor, preview.currency)} returned to your credit.`;
      return 'Lesson cancelled.';
    }
    const startAt = selected!;
    if (tutor) {
      if (!ops.tutorReschedule) throw new Error('Rescheduling is not available.');
      await ops.tutorReschedule(enrollmentId, {
        occurrenceKey,
        startAt,
        reason: reason.trim(),
        operationKey,
        ...(outsideHours ? { expectedOutsideAvailability: true } : {}),
      });
      return `Lesson moved to ${formatLessonMoment(startAt, new Date(), timeZone)}. Everyone has been told.`;
    }
    const preview = loaded.kind === 'reschedule' ? loaded.preview : undefined;
    await ops.confirmReschedule(familyId, enrollmentId, {
      occurrenceKey,
      startAt,
      operationKey,
      expectedUsesAllowance: preview?.usesAllowance ?? false,
    });
    return 'Lesson rescheduled.';
  }

  const title =
    mode === 'cancel'
      ? 'Cancel this lesson?'
      : mode === 'makeup'
        ? 'Choose a make-up time'
        : tutorMoved
          ? 'Pick another time'
          : 'Reschedule this lesson';
  const who = [lesson.classroomTitle, lesson.learnerName].filter(Boolean).join(' · ');

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-lg gap-5">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {who ? `${who} · ` : ''}
            {formatLessonMoment(lesson.startAt, new Date(), timeZone)} –{' '}
            {formatLessonTime(lesson.endAt, timeZone)}
          </DialogDescription>
        </DialogHeader>

        {loaded.kind === 'loading' ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Checking this lesson…
          </p>
        ) : loaded.kind === 'error' ? (
          <p role="alert" className="text-sm text-destructive">
            {loaded.message}
          </p>
        ) : loaded.kind === 'cancel' ? (
          <CancelTerms tutor={tutor} preview={loaded.preview} />
        ) : (
          <RescheduleChoice
            tutor={tutor}
            makeUp={mode === 'makeup'}
            tutorMoved={tutorMoved}
            preview={loaded.preview}
            options={loaded.options}
            selected={selected}
            onSelect={select}
            check={check}
            timeZone={timeZone}
          />
        )}

        {tutor && loaded.kind !== 'loading' && loaded.kind !== 'error' ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lesson-change-reason">Reason for the family</Label>
            <Textarea
              id="lesson-change-reason"
              maxLength={LESSON_REASON_MAX}
              rows={2}
              placeholder={
                mode === 'cancel'
                  ? 'For example: I’m unwell'
                  : 'For example: a conference'
              }
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        ) : null}

        {!tutor && loaded.kind === 'cancel' ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lesson-cancel-reason">Reason (optional)</Label>
            <Textarea
              id="lesson-cancel-reason"
              aria-describedby="lesson-cancel-reason-note"
              maxLength={LESSON_REASON_MAX}
              rows={2}
              placeholder={LESSON_CHANGE_COPY.familyReasonPlaceholder}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <p id="lesson-cancel-reason-note" className="text-xs text-muted-foreground">
              {LESSON_CHANGE_COPY.familyReasonNote}
            </p>
          </div>
        ) : null}

        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" disabled={saving} onClick={() => onOpenChange(false)}>
            {mode === 'cancel'
              ? 'Keep lesson'
              : mode === 'makeup'
                ? 'Not now'
                : tutorMoved
                  ? 'Keep this time'
                  : 'Keep original time'}
          </Button>
          {mode === 'cancel' && !tutor && onMoveInstead ? (
            <Button variant="outline" disabled={saving} onClick={onMoveInstead}>
              Move instead
            </Button>
          ) : null}
          <Button
            variant={mode === 'cancel' ? 'destructive' : 'default'}
            disabled={!canConfirm}
            onClick={() => void confirm()}
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {mode === 'cancel' ? 'Cancel lesson' : 'Confirm new time'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelTerms({
  tutor,
  preview,
}: {
  tutor: boolean;
  preview?: FamilySkipPreviewVM;
}) {
  const text =
    preview?.freeAfterTutorMove && !preview.billable && !tutor
      ? LESSON_CHANGE_COPY.familyFreeAfterMove
      : tutor
        ? LESSON_CHANGE_COPY.tutorCancelTerms
        : !preview
          ? ''
          : preview.billable
            ? 'This lesson will still be charged.'
            : preview.coveredByAllowance
              ? LATE_CANCEL_ALLOWANCE_COPY.preview(
                  preview.makeUpBy && formatCalendarDate(preview.makeUpBy),
                )
              : preview.estimatedCreditReturnMinor > 0
                ? `Estimated credit returned: ${formatMinor(preview.estimatedCreditReturnMinor, preview.currency)}.`
                : 'You will not be charged for this lesson.';
  const charged = !tutor && preview?.billable;
  const offer = !tutor ? preview?.monthlyOffer : undefined;
  return (
    <>
      <p
        className={`rounded-xl px-4 py-3 text-sm ${
          charged ? 'bg-warning/15 text-foreground' : 'bg-muted text-muted-foreground'
        }`}
      >
        {text}
      </p>
      {offer ? (
        <p className="rounded-xl bg-warning/15 px-4 py-3 text-sm text-foreground">
          {OFFER_COPY.monthlyWarning(offer)}
        </p>
      ) : null}
    </>
  );
}

function RescheduleChoice({
  tutor,
  makeUp,
  tutorMoved,
  preview,
  options,
  selected,
  onSelect,
  check,
  timeZone,
}: {
  tutor: boolean;
  makeUp: boolean;
  /** The family is answering a time their tutor chose. */
  tutorMoved: boolean;
  preview?: FamilyMovePreviewVM;
  options: Option[];
  selected: string | null;
  onSelect: (startAt: string | null, outsideHours?: boolean) => void;
  /** Tutors only: whether a time they type can be used. */
  check?: (startAt: string) => Promise<TutorRescheduleCheckVM>;
  timeZone: string | null;
}) {
  const now = new Date();
  const days = groupByDay(options, now, timeZone);
  const [picking, setPicking] = React.useState(false);
  const note =
    preview?.allowed === false
      ? LATE_CANCEL_ALLOWANCE_COPY.moveRefused
      : options.length === 0
        ? check
          ? LESSON_CHANGE_COPY.tutorNoTimes
          : LESSON_CHANGE_COPY.noTimes
        : preview?.usesAllowance
          ? LATE_CANCEL_ALLOWANCE_COPY.moveUses
          : tutor
            ? LESSON_CHANGE_COPY.tutorMoveTerms
            : makeUp
              ? null
              : tutorMoved
                ? LESSON_CHANGE_COPY.familyRepickTerms
                : LESSON_CHANGE_COPY.familyMoveTerms;
  return (
    <div className="flex flex-col gap-3">
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
      {days.length ? (
        <div
          role="group"
          aria-label="Replacement times"
          className="flex max-h-72 flex-col gap-3 overflow-y-auto pr-1"
        >
          {days.map((day) => (
            <div key={day.key} className="flex flex-col gap-1.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {day.label}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {day.items.map((option) => {
                  const active = option.startAt === selected;
                  return (
                    <Button
                      key={option.startAt}
                      size="sm"
                      variant={active ? 'default' : 'outline'}
                      aria-pressed={active}
                      aria-label={formatLessonMoment(option.startAt, now, timeZone)}
                      className="rounded-full"
                      onClick={() => {
                        setPicking(false);
                        onSelect(option.startAt);
                      }}
                    >
                      {formatLessonTime(option.startAt, timeZone)}
                    </Button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {check && !picking ? (
        <Button
          size="sm"
          variant="outline"
          className="self-start rounded-full"
          onClick={() => {
            onSelect(null);
            setPicking(true);
          }}
        >
          Pick another time
        </Button>
      ) : null}
      {check && picking ? (
        <AnotherTime check={check} onSelect={onSelect} timeZone={timeZone} />
      ) : null}
      {selected ? (
        <p className="text-sm">
          New time:{' '}
          <span className="font-medium">
            {formatLessonMoment(selected, now, timeZone)}
          </span>
          {tutor ? (
            <span className="mt-1 block text-muted-foreground">
              {LESSON_CHANGE_COPY.tutorFamilyChoice}
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

type TimeCheck =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'refused'; message: string }
  | { kind: 'ok'; outsideHours: boolean };

/** Any date and time, checked as it is chosen; the tutor's weekly hours only warn. */
function AnotherTime({
  check,
  onSelect,
  timeZone,
}: {
  check: (startAt: string) => Promise<TutorRescheduleCheckVM>;
  onSelect: (startAt: string | null, outsideHours?: boolean) => void;
  timeZone: string | null;
}) {
  const [date, setDate] = React.useState('');
  const [time, setTime] = React.useState('');
  const [state, setState] = React.useState<TimeCheck>({ kind: 'idle' });
  const checkRef = React.useRef(check);
  checkRef.current = check;

  React.useEffect(() => {
    onSelect(null);
    if (!date || !time) {
      setState({ kind: 'idle' });
      return;
    }
    const startAt = lessonInstant(date, time, timeZone);
    if (!startAt) {
      setState({ kind: 'refused', message: 'That time doesn’t exist on this day.' });
      return;
    }
    let live = true;
    setState({ kind: 'checking' });
    // Typing a time changes it several times; check the one they stop on.
    const timer = setTimeout(() => {
      checkRef
        .current(startAt)
        .then((result) => {
          if (!live) return;
          if (result.refusal) {
            setState({ kind: 'refused', message: result.refusal });
            return;
          }
          setState({ kind: 'ok', outsideHours: result.outsideAvailability });
          onSelect(startAt, result.outsideAvailability);
        })
        .catch((error: unknown) => {
          if (live)
            setState({
              kind: 'refused',
              message: errorText(error, 'Could not check this time. Try again.'),
            });
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [date, time, timeZone, onSelect]);

  return (
    <div className="flex flex-col gap-3 rounded-2xl border p-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="lesson-change-date">Date</Label>
          <Input
            id="lesson-change-date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="lesson-change-time">Start time</Label>
          <Input
            id="lesson-change-time"
            type="time"
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </div>
      </div>
      <div aria-live="polite" className="text-sm empty:hidden">
        {state.kind === 'checking' ? (
          <p className="text-muted-foreground">Checking this time…</p>
        ) : state.kind === 'refused' ? (
          <p className="text-destructive">{state.message}</p>
        ) : state.kind === 'ok' && state.outsideHours ? (
          <p className="rounded-xl bg-warning/15 px-3 py-2 text-foreground">
            {LESSON_CHANGE_COPY.tutorOutsideHours}
          </p>
        ) : state.kind === 'ok' ? (
          <p className="text-muted-foreground">
            This time is free for you and the student.
          </p>
        ) : null}
      </div>
    </div>
  );
}
