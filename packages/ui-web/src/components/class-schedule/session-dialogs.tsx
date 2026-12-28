'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  LESSON_CHANGE_COPY,
  type LessonCancelledBy,
  type StaffSessionBookingVM,
} from '@iconicedu/shared-types';
import { getLocalDate, getLocalTime, getTimezoneOptions } from '@iconicedu/utils';
import { Button } from '@iconicedu/ui-web/ui/button';
import { Input } from '@iconicedu/ui-web/ui/input';
import { Label } from '@iconicedu/ui-web/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@iconicedu/ui-web/ui/select';
import { RadioGroup, RadioGroupItem } from '@iconicedu/ui-web/ui/radio-group';
import { Textarea } from '@iconicedu/ui-web/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iconicedu/ui-web/ui/dialog';
import type {
  CancelSessionActionInput,
  EditSessionActionInput,
  EditSessionOutcome,
  EditSessionScope,
} from '@iconicedu/ui-web/components/class-schedule/session-action-types';

/** One session as staff edit it, from the calendar or a session tile. */
export interface EditableSession {
  id: string;
  startAt: string;
  endAt: string;
  timezone: string;
  recurring: boolean;
  /** Weekly on one day: the only shape the series-wide scopes support. */
  simpleWeekly: boolean;
  /** When the series has this session, if it was moved on its own. */
  originalStartAt?: string | null;
  originalEndAt?: string | null;
  reason?: string | null;
}

const toMinutes = (time: string) => {
  const [hour = NaN, minute = NaN] = time.split(':').map(Number);
  return hour * 60 + minute;
};

/** Minutes from one time to the other; an hour when they don't make a range. */
function minutesBetween(start: string, end: string) {
  const minutes = toMinutes(end) - toMinutes(start);
  return minutes > 0 ? minutes : 60;
}

function addMinutes(time: string, minutes: number) {
  const total = (toMinutes(time) + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

const addOneHour = (time: string) => addMinutes(time, 60);

const SCOPES: Array<{ value: EditSessionScope; label: string }> = [
  { value: 'occurrence', label: 'This event' },
  { value: 'thisAndFollowing', label: 'This and following events' },
  { value: 'all', label: 'All events' },
];

/**
 * Whether the series can change along with this session: a weekly series on one day,
 * from a session that hasn't started. The API checks the same.
 */
const canChangeSeries = (session: EditableSession) =>
  session.recurring && session.simpleWeekly && Date.parse(session.startAt) > Date.now();

function ScopePicker({
  idPrefix,
  label,
  value,
  onChange,
  disabled,
}: {
  idPrefix: string;
  label: string;
  value: EditSessionScope;
  onChange: (scope: EditSessionScope) => void;
  disabled: boolean;
}) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(next) => onChange(next as EditSessionScope)}
      className="gap-2"
      disabled={disabled}
    >
      {SCOPES.map((scope) => (
        <div key={scope.value} className="flex items-center gap-2">
          <RadioGroupItem value={scope.value} id={`${idPrefix}-${scope.value}`} />
          <Label
            htmlFor={`${idPrefix}-${scope.value}`}
            className="cursor-pointer font-normal"
          >
            {scope.label}
          </Label>
        </div>
      ))}
    </RadioGroup>
  );
}

/** The date and times a form starts from, in the schedule's timezone. */
function timingOf(startAt: string, endAt: string, timezone: string) {
  const startTime = getLocalTime(startAt, timezone) ?? '09:00';
  return {
    date: getLocalDate(startAt, timezone) ?? startAt.slice(0, 10),
    startTime,
    endTime: getLocalTime(endAt, timezone) ?? addOneHour(startTime),
    timezone,
  };
}

const weekdayName = (date: string) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  );

const EDIT_COPY: Record<EditSessionScope, { title: string; description: string }> = {
  occurrence: {
    title: 'Edit this session',
    description: 'Only this session moves.',
  },
  thisAndFollowing: {
    title: 'Edit this and following sessions',
    description:
      'This session and every later one move to the day and time you pick. Earlier sessions stay as they are.',
  },
  all: {
    title: 'Edit all sessions in this series',
    description:
      'Every session still to come moves to the day and time you pick. Past sessions stay as they are.',
  },
};

/** Staff move one session, or its series. `session` is null while it is being read. */
export function EditSessionDialog({
  session,
  open,
  onOpenChange,
  loadBooking,
  onSave,
}: {
  session: EditableSession | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Reads the session's booking: a booked class changes its weekly time in Billing. */
  loadBooking?: () => Promise<StaffSessionBookingVM | null>;
  /** Saves the edit; rejects after telling the person why it could not. */
  onSave: (input: EditSessionActionInput) => Promise<EditSessionOutcome | void>;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        {session ? (
          <EditSessionForm
            key={session.id}
            session={session}
            saving={saving}
            setSaving={setSaving}
            onClose={() => onOpenChange(false)}
            loadBooking={loadBooking}
            onSave={onSave}
          />
        ) : (
          <DialogHeader>
            <DialogTitle>Edit this session</DialogTitle>
            <DialogDescription>Loading this session…</DialogDescription>
          </DialogHeader>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditSessionForm({
  session,
  saving,
  setSaving,
  onClose,
  loadBooking,
  onSave,
}: {
  session: EditableSession;
  saving: boolean;
  setSaving: (saving: boolean) => void;
  onClose: () => void;
  loadBooking?: () => Promise<StaffSessionBookingVM | null>;
  onSave: (input: EditSessionActionInput) => Promise<EditSessionOutcome | void>;
}) {
  const timezoneOptions = useMemo(() => getTimezoneOptions(), []);
  const scheduleTimezone = session.timezone;
  const sessionTiming = timingOf(session.startAt, session.endAt, scheduleTimezone);
  // A session moved on its own must not hand its one-off day to the whole series.
  const seriesTiming = timingOf(
    session.originalStartAt ?? session.startAt,
    session.originalEndAt ?? session.endAt,
    scheduleTimezone,
  );
  const [timing, setTiming] = useState(sessionTiming);
  const { date: editDate, startTime: editStartTime, endTime: editEndTime } = timing;
  const change = (next: Partial<typeof timing>) =>
    setTiming((current) => ({ ...current, ...next }));
  const [editReason, setEditReason] = useState(session.reason ?? '');
  const [editScope, setEditScope] = useState<EditSessionScope>('occurrence');
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    futureOverrideCount: number;
    futureExceptionCount: number;
  } | null>(null);
  const isEditTimeRangeValid =
    Boolean(editStartTime) && Boolean(editEndTime) && editStartTime < editEndTime;
  const seriesEditable = canChangeSeries(session);
  // 'checking' until the booking is read, so a booked class never offers the choice.
  const [booked, setBooked] = useState<boolean | 'checking'>(
    loadBooking && seriesEditable ? 'checking' : false,
  );
  useEffect(() => {
    if (booked !== 'checking' || !loadBooking) return;
    let live = true;
    loadBooking()
      .then((booking) => live && setBooked(booking !== null))
      // The API refuses a series change on a booked class, with the same words.
      .catch(() => live && setBooked(false));
    return () => {
      live = false;
    };
    // Read once each time the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One session keeps its series' timezone; moving the series can change it.
  const lockTimezoneToSchedule = session.recurring && editScope === 'occurrence';
  const editTimezone = lockTimezoneToSchedule ? scheduleTimezone : timing.timezone;
  const startingPoint = editScope === 'occurrence' ? sessionTiming : seriesTiming;
  const isSameTiming = (other: typeof timing) =>
    editDate === other.date &&
    editStartTime === other.startTime &&
    editEndTime === other.endTime &&
    editTimezone === other.timezone;
  const unchanged =
    isSameTiming(startingPoint) &&
    // A note can be reworded on a session that was already moved.
    !(
      editScope === 'occurrence' &&
      session.reason &&
      editReason.trim() !== session.reason.trim()
    );

  const changeScope = (scope: EditSessionScope) => {
    // Keep what the person typed; otherwise start from what the choice covers.
    if (isSameTiming(startingPoint))
      setTiming(scope === 'occurrence' ? sessionTiming : seriesTiming);
    setEditScope(scope);
    setPendingConfirmation(null);
  };

  const save = async (confirmDropFutureOverrides = false) => {
    if (!editDate || !isEditTimeRangeValid) return;
    setSaving(true);
    try {
      const outcome = await onSave({
        date: editDate,
        startTime: editStartTime,
        endTime: editEndTime,
        timezone: editTimezone,
        reason: editReason,
        scope: editScope,
        confirmDropFutureOverrides,
      });
      if (outcome?.requiresConfirmation) {
        setPendingConfirmation({
          futureOverrideCount: outcome.futureOverrideCount,
          futureExceptionCount: outcome.futureExceptionCount,
        });
        return;
      }
      onClose();
    } catch {
      // `onSave` has said why; the form stays open to try again.
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{EDIT_COPY[editScope].title}</DialogTitle>
        <DialogDescription>
          {session.recurring
            ? EDIT_COPY[editScope].description
            : 'Pick a new day or time for this session.'}
        </DialogDescription>
      </DialogHeader>
      {booked === true ? (
        <p className="rounded-xl bg-muted px-4 py-3 text-sm text-foreground">
          {LESSON_CHANGE_COPY.staffBookedSeries}
        </p>
      ) : seriesEditable ? (
        <ScopePicker
          idPrefix={`edit-session-scope-${session.id}`}
          label="Which sessions change?"
          value={editScope}
          onChange={changeScope}
          disabled={saving || booked === 'checking'}
        />
      ) : session.recurring && !session.simpleWeekly ? (
        <p className="text-sm text-muted-foreground">
          This class meets on more than one day or on another pattern. To change every
          session, edit the full schedule.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`edit-session-date-${session.id}`}>
            {editScope === 'occurrence' ? 'Date' : 'New day (from date)'}
          </Label>
          <Input
            id={`edit-session-date-${session.id}`}
            type="date"
            value={editDate}
            onChange={(event) => change({ date: event.target.value })}
            disabled={saving || Boolean(pendingConfirmation)}
          />
          {editScope !== 'occurrence' && editDate ? (
            <p className="text-xs text-muted-foreground">
              Moves to {weekdayName(editDate)}s.
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`edit-session-timezone-${session.id}`}>Timezone</Label>
          <Select
            value={editTimezone}
            onValueChange={(timezone) => change({ timezone })}
            disabled={saving || lockTimezoneToSchedule || Boolean(pendingConfirmation)}
          >
            <SelectTrigger id={`edit-session-timezone-${session.id}`}>
              <SelectValue placeholder="Select timezone" />
            </SelectTrigger>
            <SelectContent>
              {timezoneOptions.map((timezoneOption) => (
                <SelectItem key={timezoneOption.name} value={timezoneOption.name}>
                  {timezoneOption.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {lockTimezoneToSchedule ? (
            <p className="text-xs text-muted-foreground">
              A single session keeps the series’ timezone.
            </p>
          ) : null}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`edit-session-start-time-${session.id}`}>Start time</Label>
          <Input
            id={`edit-session-start-time-${session.id}`}
            type="time"
            value={editStartTime}
            onChange={(event) => {
              const startTime = event.target.value;
              // Move the end along, keeping the session's length.
              change(
                startTime
                  ? {
                      startTime,
                      endTime: addMinutes(
                        startTime,
                        minutesBetween(editStartTime, editEndTime),
                      ),
                    }
                  : { startTime },
              );
            }}
            disabled={saving || Boolean(pendingConfirmation)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`edit-session-end-time-${session.id}`}>End time</Label>
          <Input
            id={`edit-session-end-time-${session.id}`}
            type="time"
            value={editEndTime}
            onChange={(event) => change({ endTime: event.target.value })}
            disabled={saving || Boolean(pendingConfirmation)}
          />
          {!isEditTimeRangeValid ? (
            <p className="text-xs text-destructive">End time must be after start time.</p>
          ) : null}
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`edit-session-reason-${session.id}`}>Reason (optional)</Label>
        <Textarea
          id={`edit-session-reason-${session.id}`}
          value={editReason}
          onChange={(event) => setEditReason(event.target.value)}
          placeholder="Add a short note about the session update."
          rows={3}
          disabled={saving}
        />
      </div>
      {pendingConfirmation ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          This will drop {pendingConfirmation.futureOverrideCount} upcoming one-off change
          {pendingConfirmation.futureOverrideCount === 1 ? '' : 's'} and{' '}
          {pendingConfirmation.futureExceptionCount} upcoming cancellation
          {pendingConfirmation.futureExceptionCount === 1 ? '' : 's'} on the old day —
          they no longer apply once the series moves. Date, time, and timezone are locked
          while this is showing; use Back to change them.
        </div>
      ) : null}
      <DialogFooter>
        {pendingConfirmation ? (
          <>
            <Button
              variant="outline"
              onClick={() => setPendingConfirmation(null)}
              disabled={saving}
            >
              Back
            </Button>
            <Button
              variant="destructive"
              onClick={() => save(true)}
              disabled={saving || !editDate || !isEditTimeRangeValid}
            >
              {saving ? 'Saving...' : 'Drop overrides & save'}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              onClick={() => save(false)}
              disabled={saving || unchanged || !editDate || !isEditTimeRangeValid}
            >
              {saving ? 'Saving...' : 'Save changes'}
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}

type BookingState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; booking: StaffSessionBookingVM | null };

const REASON_MIN = 3;

/**
 * Staff cancel one session. For a booked lesson they say who cancelled, since that
 * decides whether the family is charged, and see the consequence first.
 */
export function CancelSessionDialog({
  open,
  onOpenChange,
  ...form
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Lets an unbooked weekly class cancel its later sessions too. */
  session?: EditableSession | null;
  /** Reads the session's booking; without it the session is cancelled as an unbooked one. */
  loadBooking?: () => Promise<StaffSessionBookingVM | null>;
  /** Cancels; rejects after telling the person why it could not. */
  onConfirm: (input: CancelSessionActionInput) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <CancelSessionForm
          {...form}
          saving={saving}
          setSaving={setSaving}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

const CANCEL_COPY: Record<EditSessionScope, string> = {
  occurrence:
    'Add an optional reason for the cancellation. This session will be marked as cancelled on the calendar.',
  thisAndFollowing:
    'This session and every later one come off the calendar. Earlier sessions stay as they are.',
  all: 'Every session still to come is taken off the calendar. Past sessions stay as they are.',
};

function CancelSessionForm({
  session,
  loadBooking,
  onConfirm,
  saving,
  setSaving,
  onClose,
}: {
  session?: EditableSession | null;
  loadBooking?: () => Promise<StaffSessionBookingVM | null>;
  onConfirm: (input: CancelSessionActionInput) => Promise<void>;
  saving: boolean;
  setSaving: (saving: boolean) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<BookingState>(
    loadBooking ? { kind: 'loading' } : { kind: 'ready', booking: null },
  );
  const [cancelledBy, setCancelledBy] = useState<LessonCancelledBy | null>(null);
  const [scope, setScope] = useState<EditSessionScope>('occurrence');
  const [reason, setReason] = useState('');
  // One key while the window is open, so trying again can't cancel twice.
  const [operationKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (!loadBooking) return;
    let live = true;
    loadBooking()
      .then((booking) => {
        if (!live) return;
        setState({ kind: 'ready', booking });
        // One family can't cancel everyone's lesson (ADR-042 §4).
        if (booking?.group) setCancelledBy('tutor');
      })
      .catch(() => live && setState({ kind: 'error' }));
    return () => {
      live = false;
    };
    // Read once each time the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const booking = state.kind === 'ready' ? state.booking : null;
  const blocked = booking !== null && !booking.canCancel;
  const ready =
    state.kind === 'ready' &&
    !blocked &&
    (!booking || (cancelledBy !== null && reason.trim().length >= REASON_MIN));

  const confirm = async () => {
    setSaving(true);
    try {
      await onConfirm({
        reason,
        ...(!booking && scope !== 'occurrence' ? { scope } : {}),
        ...(booking && cancelledBy
          ? {
              booking: {
                enrollmentId: booking.enrollmentId,
                cancelledBy,
                operationKey,
                expectedBillable:
                  cancelledBy === 'family'
                    ? booking.familyCancellation?.billable
                    : undefined,
              },
            }
          : {}),
      });
      onClose();
    } catch {
      // `onConfirm` has said why; the window stays open to try again.
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {scope === 'occurrence'
            ? 'Cancel this session?'
            : scope === 'all'
              ? 'Cancel all sessions in this series?'
              : 'Cancel this and following sessions?'}
        </DialogTitle>
        <DialogDescription>
          {state.kind === 'loading'
            ? 'Checking this session…'
            : state.kind === 'error'
              ? 'Could not check this session. Close this and try again.'
              : blocked
                ? LESSON_CHANGE_COPY.staffCannotCancel
                : booking?.group
                  ? 'This is a booked group class.'
                  : booking
                    ? 'This is a booked lesson. Who cancelled decides whether the family is charged.'
                    : CANCEL_COPY[scope]}
        </DialogDescription>
      </DialogHeader>
      {state.kind === 'ready' && !booking && session && canChangeSeries(session) ? (
        <ScopePicker
          idPrefix="cancel-session-scope"
          label="Which sessions are cancelled?"
          value={scope}
          onChange={setScope}
          disabled={saving}
        />
      ) : null}
      {booking && !blocked ? (
        <div className="space-y-3">
          {booking.group ? null : (
            <RadioGroup
              aria-label="Who cancelled?"
              value={cancelledBy ?? ''}
              onValueChange={(value) => setCancelledBy(value as LessonCancelledBy)}
              className="gap-2"
              disabled={saving}
            >
              {(
                [
                  ['family', 'The family cancelled'],
                  ['tutor', 'The tutor cancelled'],
                ] as const
              ).map(([value, label]) => (
                <div key={value} className="flex items-center gap-2">
                  <RadioGroupItem value={value} id={`cancelled-by-${value}`} />
                  <Label
                    htmlFor={`cancelled-by-${value}`}
                    className="cursor-pointer font-normal"
                  >
                    {label}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          )}
          {cancelledBy ? (
            <p
              role="status"
              className="rounded-xl bg-muted px-4 py-3 text-sm text-foreground"
            >
              {booking.group
                ? LESSON_CHANGE_COPY.staffGroupCancelled
                : cancelledBy === 'tutor' || !booking.familyCancellation
                  ? LESSON_CHANGE_COPY.staffTutorCancelled
                  : LESSON_CHANGE_COPY.staffFamilyCancelled(booking.familyCancellation)}
            </p>
          ) : null}
        </div>
      ) : null}
      {state.kind === 'ready' && !blocked ? (
        <div className="space-y-2">
          <Label htmlFor="cancel-session-reason">
            {booking ? 'Reason' : 'Reason (optional)'}
          </Label>
          <Textarea
            id="cancel-session-reason"
            value={reason}
            maxLength={1000}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Add a short note about why this session is cancelled."
            rows={4}
            disabled={saving}
          />
        </div>
      ) : null}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={saving}>
          {scope === 'occurrence' ? 'Keep session' : 'Keep sessions'}
        </Button>
        {blocked ? null : (
          <Button
            variant="destructive"
            onClick={() => void confirm()}
            disabled={saving || !ready}
          >
            {saving ? 'Cancelling...' : 'Confirm cancel'}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
