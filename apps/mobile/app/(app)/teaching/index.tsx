import React, { useEffect, useMemo, useState } from 'react';
import {
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react-native';
import {
  DAY_KEYS,
  describeOwnPayRequest,
  describeTutorRatePreview,
  rateStartMessage,
  type DayAvailability,
  type DayKey,
  TUTOR_CANCELLATION_TERMS_COPY,
  type TutorCancellationTermsVM,
  type TutorAwayPeriodInput,
  type TutorAwayPeriodVM,
  type TutorAwayPreviewVM,
  type TutorBusyKind,
  type TutorOwnRatePreviewVM,
  type TutorRateBoundsVM,
  type TutorRateVersionVM,
  type TutorSubjectRateVM,
} from '@iconicedu/shared-types';
import {
  AvailabilitySkeleton,
  AwayTimesSkeleton,
  CancellationTermsSkeleton,
  RatesSkeleton,
} from '@/components/skeletons';
import { ApiError } from '@/lib/api/http-client';
import { LessonTallySection } from '@/components/lessons/lesson-tally-section';
import { TutorInviteSection } from '@/components/teaching/tutor-invite-section';
import { ExtraLessonsSection } from '@/components/teaching/extra-lessons-section';
import { NewClassSection } from '@/components/teaching/new-class-section';
import {
  createTutorAway,
  fetchOwnCancellationTerms,
  fetchOwnTutorRates,
  fetchTutorAwayPeriods,
  fetchTutorCalendar,
  previewOwnClassroomRate,
  previewTutorAway,
  removeTutorAway,
  saveTutorAvailability,
  submitOwnCancellationTerms,
  submitOwnClassroomRate,
  submitOwnTutorRate,
  updateTutorAway,
} from '@/lib/api/tutor-booking';
import { addWeeks, formatMinor } from '@/lib/billing/billing-format';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';

type Styles = ReturnType<typeof makeBillingStyles>;
type Tab =
  | 'availability'
  | 'away'
  | 'rates'
  | 'cancellations'
  | 'lessons'
  | 'extra'
  | 'new-class'
  | 'invite';

const BUSY_LABELS: Record<TutorBusyKind, string> = {
  lesson: 'Class',
  hold: 'Held',
  away: 'Away',
  closure: 'Closed',
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function today() {
  return new Date().toISOString().slice(0, 10);
}

function message(error: unknown, fallback: string) {
  return error instanceof ApiError && error.status < 500 && error.message
    ? error.message
    : fallback;
}

/** Parses "45" or "45.5" in major units into minor units (two decimals). */
export function parseRateToMinor(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole, fraction = ''] = trimmed.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function formatPeriod(period: TutorAwayPeriodVM) {
  if (period.allDay) {
    return period.startDate === period.endDate
      ? `${period.startDate} (all day)`
      : `${period.startDate} to ${period.endDate} (all day)`;
  }
  return `${period.startDate} ${period.startTime} to ${period.endDate} ${period.endTime}`;
}

function formatInstant(iso: string, timezone: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function Button({
  label,
  onPress,
  disabled,
  secondary,
  s,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  s: Styles;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled ?? false }}
      disabled={disabled}
      onPress={onPress}
      style={[secondary ? s.secondaryButton : s.button, disabled && s.disabled]}
    >
      <Text style={secondary ? s.secondaryButtonText : s.buttonText}>{label}</Text>
    </TouchableOpacity>
  );
}

/** TASK-037: weekly availability with the week's classes, holds and away time marked busy. */
export function AvailabilitySection({ orgId, s }: { orgId: string; s: Styles }) {
  const queryClient = useQueryClient();
  const [weekStart, setWeekStart] = useState<string>();
  const [day, setDay] = useState<DayKey>('Mon');
  const [draft, setDraft] = useState<DayAvailability>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const calendar = useQuery({
    queryKey: ['tutor-calendar', orgId, weekStart ?? 'current'],
    queryFn: () => fetchTutorCalendar(orgId, weekStart),
  });
  useEffect(() => {
    if (calendar.data && !draft) setDraft(calendar.data.availability);
  }, [calendar.data, draft]);

  if (calendar.isLoading || !draft) {
    return calendar.error ? (
      <Text style={s.error}>
        {message(calendar.error, 'Could not load your calendar.')}
      </Text>
    ) : (
      <AvailabilitySkeleton />
    );
  }
  const data = calendar.data!;
  const busyByHour = new Map(
    data.busyHours
      .filter((cell) => cell.day === day)
      .map((cell) => [cell.hour, cell.kinds]),
  );
  const toggle = (hour: number) => {
    const hours = draft[day] ?? [];
    setNotice('');
    setDraft({
      ...draft,
      [day]: hours.includes(hour)
        ? hours.filter((item) => item !== hour)
        : [...hours, hour].sort((a, b) => a - b),
    });
  };
  const save = async () => {
    setBusy(true);
    setProblem('');
    try {
      const result = await saveTutorAvailability(orgId, draft);
      setDraft(result.availability);
      setNotice('Availability saved.');
      await queryClient.invalidateQueries({ queryKey: ['tutor-calendar', orgId] });
    } catch (error) {
      setProblem(message(error, 'Could not save your availability.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <Text style={s.title}>Weekly availability</Text>
      <Text style={s.muted}>
        Tap the hours families can book every week. Busy hours already have a class, a
        family&apos;s hold, your away time or a closure in the week of {data.weekStart}{' '}
        (times in {data.timezone}).
      </Text>
      <View style={s.row}>
        <Button
          secondary
          label="Previous week"
          onPress={() => setWeekStart(addWeeks(data.weekStart, -1))}
          s={s}
        />
        <Button
          secondary
          label="Next week"
          onPress={() => setWeekStart(addWeeks(data.weekStart, 1))}
          s={s}
        />
      </View>
      <View style={s.chips}>
        {DAY_KEYS.map((key) => (
          <TouchableOpacity
            key={key}
            accessibilityRole="button"
            accessibilityLabel={`Show ${key}`}
            onPress={() => setDay(key)}
            style={[s.chip, day === key && s.chipSelected]}
          >
            <Text style={s.chipText}>
              {key}
              {data.busyHours.some((cell) => cell.day === key) ? ' •' : ''}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      <View style={s.chips}>
        {Array.from({ length: 24 }, (_, hour) => {
          const selected = draft[day]?.includes(hour) ?? false;
          const kinds = busyByHour.get(hour);
          const busyLabel = kinds?.map((kind) => BUSY_LABELS[kind]).join(', ');
          const label = `${String(hour).padStart(2, '0')}:00`;
          return (
            <TouchableOpacity
              key={hour}
              accessibilityRole="button"
              accessibilityLabel={busyLabel ? `${label} (busy: ${busyLabel})` : label}
              accessibilityState={{ selected }}
              onPress={() => toggle(hour)}
              style={[
                s.chip,
                selected && s.chipSelected,
                kinds && { borderStyle: 'dashed' },
              ]}
            >
              <Text style={s.chipText}>
                {label}
                {busyLabel ? ` · ${busyLabel}` : ''}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {problem ? <Text style={s.error}>{problem}</Text> : null}
      {notice ? <Text style={s.muted}>{notice}</Text> : null}
      <Button
        label="Save availability"
        disabled={busy}
        onPress={() => void save()}
        s={s}
      />
      <Text style={s.title}>Busy this week</Text>
      {data.busy.length ? (
        data.busy.map((period) => (
          <Text key={`${period.kind}-${period.startAt}`} style={s.body}>
            {BUSY_LABELS[period.kind]}: {formatInstant(period.startAt, data.timezone)}
            {period.title ? ` · ${period.title}` : ''}
          </Text>
        ))
      ) : (
        <Text style={s.muted}>Nothing booked this week.</Text>
      )}
    </View>
  );
}

const EMPTY_FORM = {
  allDay: true,
  startDate: '',
  endDate: '',
  startTime: '',
  endTime: '',
  reason: '',
};

/** TASK-038: the tutor's own away periods, previewed before saving. */
export function AwaySection({ orgId, s }: { orgId: string; s: Styles }) {
  const queryClient = useQueryClient();
  const periods = useQuery({
    queryKey: ['tutor-away', orgId],
    queryFn: () => fetchTutorAwayPeriods(orgId),
  });
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<TutorAwayPreviewVM>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');

  const update = (patch: Partial<typeof EMPTY_FORM>) => {
    setForm((current) => ({ ...current, ...patch }));
    setPreview(undefined);
  };
  const input = (): TutorAwayPeriodInput | null => {
    const endDate = form.endDate || form.startDate;
    if (!DATE.test(form.startDate) || !DATE.test(endDate)) return null;
    if (!form.allDay && (!TIME.test(form.startTime) || !TIME.test(form.endTime)))
      return null;
    return {
      allDay: form.allDay,
      startDate: form.startDate,
      endDate,
      ...(form.allDay ? {} : { startTime: form.startTime, endTime: form.endTime }),
      reason: form.reason.trim() || null,
    };
  };
  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      await action();
    } catch (error) {
      setProblem(message(error, fallback));
    } finally {
      setBusy(false);
    }
  };
  const check = () => {
    const value = input();
    if (!value) {
      setProblem('Enter dates as YYYY-MM-DD and times as HH:MM.');
      return;
    }
    void run(
      async () => setPreview(await previewTutorAway(orgId, value)),
      'Could not check that time.',
    );
  };
  const save = () => {
    const value = input();
    if (!value) return;
    void run(async () => {
      if (editingId) await updateTutorAway(orgId, editingId, value);
      else await createTutorAway(orgId, value);
      setForm(EMPTY_FORM);
      setEditingId(null);
      setPreview(undefined);
      setNotice(editingId ? 'Away time updated.' : 'Away time added.');
      await queryClient.invalidateQueries({ queryKey: ['tutor-away', orgId] });
      await queryClient.invalidateQueries({ queryKey: ['tutor-calendar', orgId] });
    }, 'Could not save your away time.');
  };
  const remove = (period: TutorAwayPeriodVM) =>
    void run(async () => {
      await removeTutorAway(orgId, period.id);
      setNotice('Away time removed.');
      await queryClient.invalidateQueries({ queryKey: ['tutor-away', orgId] });
      await queryClient.invalidateQueries({ queryKey: ['tutor-calendar', orgId] });
    }, 'Could not remove that away time.');
  const edit = (period: TutorAwayPeriodVM) => {
    setEditingId(period.id);
    setPreview(undefined);
    setForm({
      allDay: period.allDay,
      startDate: period.startDate,
      endDate: period.endDate,
      startTime: period.startTime ?? '',
      endTime: period.endTime ?? '',
      reason: period.reason ?? '',
    });
  };

  const field = (label: string, key: keyof typeof EMPTY_FORM, placeholder: string) => (
    <View style={{ gap: 4 }}>
      <Text style={s.muted}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={String(form[key])}
        placeholder={placeholder}
        autoCapitalize="none"
        onChangeText={(text) => update({ [key]: text })}
        style={[s.secondaryButton, { alignItems: 'stretch' }, s.body]}
      />
    </View>
  );

  return (
    <View style={{ gap: 12 }}>
      <View style={s.card}>
        <Text style={s.title}>{editingId ? 'Edit away time' : 'Add away time'}</Text>
        <Text style={s.muted}>
          Families cannot book you while you are away. Classes already booked stay booked;
          staff move or cancel them with the families. Your reason is private to you and
          staff.
        </Text>
        <View style={s.row}>
          <Text style={s.body}>All day</Text>
          <Switch
            accessibilityLabel="All day"
            value={form.allDay}
            onValueChange={(allDay) => update({ allDay })}
          />
        </View>
        {field(form.allDay ? 'First day' : 'Start date', 'startDate', today())}
        {field(form.allDay ? 'Last day' : 'End date', 'endDate', 'Same day')}
        {form.allDay ? null : field('Start time', 'startTime', '09:00')}
        {form.allDay ? null : field('End time', 'endTime', '17:00')}
        {field('Reason (optional, private)', 'reason', 'Vacation')}
        <Button secondary label="Check this time" disabled={busy} onPress={check} s={s} />
        {preview ? (
          <View style={{ gap: 6 }}>
            {preview.activeHolds.length ? (
              <Text style={s.error}>
                A family is holding a time with you in this period. Try again after the
                hold ends, or ask staff to release it.
              </Text>
            ) : null}
            {preview.affectedLessons.length ? (
              <>
                <Text style={s.body}>These booked classes stay booked:</Text>
                {preview.affectedLessons.map((lesson) => (
                  <Text key={`${lesson.startAt}-${lesson.title}`} style={s.muted}>
                    {lesson.title}, {formatInstant(lesson.startAt, preview.timezone)}
                  </Text>
                ))}
              </>
            ) : (
              <Text style={s.muted}>No booked classes in this time.</Text>
            )}
            <Button
              label={editingId ? 'Save changes' : 'Add away time'}
              disabled={busy || !preview.canSave}
              onPress={save}
              s={s}
            />
          </View>
        ) : null}
        {problem ? <Text style={s.error}>{problem}</Text> : null}
        {notice ? <Text style={s.muted}>{notice}</Text> : null}
      </View>
      <Text style={s.sectionLabel}>Upcoming away times</Text>
      {periods.data?.periods.length ? (
        periods.data.periods.map((period) => (
          <View key={period.id} style={s.card}>
            <Text style={s.body}>{formatPeriod(period)}</Text>
            {period.reason ? <Text style={s.muted}>{period.reason}</Text> : null}
            <View style={s.row}>
              <Button secondary label="Edit" onPress={() => edit(period)} s={s} />
              <Button
                secondary
                label="Remove"
                disabled={busy}
                onPress={() => remove(period)}
                s={s}
              />
            </View>
          </View>
        ))
      ) : periods.isLoading ? (
        <AwayTimesSkeleton />
      ) : (
        <Text style={s.muted}>No upcoming away times.</Text>
      )}
    </View>
  );
}

type RateInput = { currency: string; amount: number; effectiveFrom: string };

/** #369: the tutor's pay and the real start date, before they send a classroom rate. */
function ClassroomRatePreview({
  orgId,
  classroomId,
  currency,
  amount,
  effectiveFrom,
  s,
}: RateInput & { orgId: string; classroomId: string; s: Styles }) {
  const [result, setResult] = useState<TutorOwnRatePreviewVM | 'failed'>();
  useEffect(() => {
    setResult(undefined);
    let current = true;
    const timer = setTimeout(() => {
      previewOwnClassroomRate(orgId, classroomId, {
        currency,
        amount,
        effectiveFrom,
      }).then(
        (preview) => current && setResult(preview),
        () => current && setResult('failed'),
      );
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [orgId, classroomId, currency, amount, effectiveFrom]);

  if (!result) return null;
  const { blocked, text } =
    result === 'failed'
      ? { blocked: false, text: 'Could not preview this rate. You can still send it.' }
      : describeTutorRatePreview(result, (value) => formatMinor(value, currency));
  return (
    <Text accessibilityLiveRegion="polite" style={blocked ? s.error : s.muted}>
      {text}
    </Text>
  );
}

function RateRow({
  orgId,
  name,
  detail,
  rates,
  fallback,
  fallbackLabel,
  currency,
  bounds,
  onSubmit,
  renderPreview,
  s,
}: {
  orgId: string;
  name: string;
  detail?: string;
  rates: Pick<
    TutorSubjectRateVM,
    'currentRate' | 'upcomingRate' | 'pendingRate' | 'declinedRate'
  >;
  /** The rate that applies while there is no rate of this kind, and where it is from. */
  fallback: TutorRateVersionVM | null;
  fallbackLabel: string;
  currency: string;
  bounds: TutorRateBoundsVM | null | undefined;
  onSubmit: (input: RateInput) => Promise<unknown>;
  renderPreview?: (input: RateInput) => React.ReactNode;
  s: Styles;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const current = rates.currentRate ?? fallback;
  const canSubmit = !!bounds?.allowTutorSubmission;
  const requiresApproval = bounds?.requireStaffApproval ?? true;

  /** The rate to send, or what is wrong with what was typed. */
  const read = (): RateInput | string => {
    const minor = parseRateToMinor(amount);
    if (minor === null) return 'Enter the rate as an amount, like 45.00.';
    if (bounds && (minor < bounds.minimumMinor || minor > bounds.maximumMinor)) {
      return `Choose a rate from ${formatMinor(bounds.minimumMinor, currency)} to ${formatMinor(bounds.maximumMinor, currency)}.`;
    }
    if (!DATE.test(effectiveFrom) || effectiveFrom <= today()) {
      return 'Choose a start date after today, as YYYY-MM-DD.';
    }
    return { currency, amount: minor, effectiveFrom };
  };
  const draft = read();

  const submit = async () => {
    if (typeof draft === 'string') return setProblem(draft);
    setBusy(true);
    setProblem('');
    try {
      const saved = await onSubmit(draft);
      setOpen(false);
      setNotice(
        requiresApproval
          ? `Sent for approval. It applies from ${effectiveFrom} once staff approve it.`
          : `Saved. ${rateStartMessage(effectiveFrom, saved)}`,
      );
      await queryClient.invalidateQueries({ queryKey: ['tutor-rates', orgId] });
    } catch (error) {
      setProblem(message(error, 'Could not submit your rate.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <Text style={s.title}>{name}</Text>
      {detail ? <Text style={s.muted}>{detail}</Text> : null}
      <Text style={s.muted}>
        {current
          ? `${formatMinor(current.amountMinor, currency)} per lesson${rates.currentRate ? '' : ` (${fallbackLabel})`}`
          : 'No rate set yet'}
      </Text>
      {rates.upcomingRate ? (
        <Text style={s.body}>
          {formatMinor(rates.upcomingRate.amountMinor, currency)} from{' '}
          {rates.upcomingRate.effectiveFrom}
        </Text>
      ) : null}
      {rates.pendingRate ? (
        <Text style={s.body}>
          Awaiting approval: {formatMinor(rates.pendingRate.amountMinor, currency)} from{' '}
          {rates.pendingRate.effectiveFrom}
        </Text>
      ) : null}
      {rates.declinedRate ? (
        <Text style={s.body}>
          Declined: {formatMinor(rates.declinedRate.amountMinor, currency)} from{' '}
          {rates.declinedRate.effectiveFrom}. {rates.declinedRate.reason}
        </Text>
      ) : null}
      <Text style={s.muted}>
        {bounds && canSubmit
          ? `The academy allows ${formatMinor(bounds.minimumMinor, currency)} to ${formatMinor(bounds.maximumMinor, currency)}.${requiresApproval ? ' Staff approve each change before it applies.' : ''}`
          : 'Set by the academy; contact staff to change it.'}
      </Text>
      {notice ? <Text style={s.muted}>{notice}</Text> : null}
      {canSubmit && !open ? (
        <Button
          secondary
          label={`Change ${name} rate`}
          onPress={() => setOpen(true)}
          s={s}
        />
      ) : null}
      {open ? (
        <View style={{ gap: 8 }}>
          <TextInput
            accessibilityLabel={`New ${name} rate (${currency})`}
            keyboardType="decimal-pad"
            value={amount}
            placeholder="45.00"
            onChangeText={setAmount}
            style={[s.secondaryButton, { alignItems: 'stretch' }, s.body]}
          />
          <TextInput
            accessibilityLabel="Takes effect on"
            value={effectiveFrom}
            placeholder="YYYY-MM-DD"
            autoCapitalize="none"
            onChangeText={setEffectiveFrom}
            style={[s.secondaryButton, { alignItems: 'stretch' }, s.body]}
          />
          {typeof draft === 'string' ? null : renderPreview?.(draft)}
          {problem ? <Text style={s.error}>{problem}</Text> : null}
          <Button
            label={requiresApproval ? 'Send for approval' : 'Save rate'}
            disabled={busy}
            onPress={() => void submit()}
            s={s}
          />
        </View>
      ) : null}
    </View>
  );
}

/**
 * TASK-029: the tutor's rate per subject within the academy's bounds, and their
 * own rate for each classroom, which overrides the subject rate there.
 */
export function RatesSection({ orgId, s }: { orgId: string; s: Styles }) {
  const rates = useQuery({
    queryKey: ['tutor-rates', orgId],
    queryFn: () => fetchOwnTutorRates(orgId, today()),
  });
  if (rates.error) {
    return (
      <Text style={s.error}>{message(rates.error, 'Could not load your rates.')}</Text>
    );
  }
  if (!rates.data) return <RatesSkeleton />;
  const { currency, subjects, classrooms = [], payRequest } = rates.data;
  // ADR-026 step 2c: where the pay the tutor asked for at sign-up stands.
  const payRequestText = payRequest
    ? describeOwnPayRequest(payRequest, formatMinor)
    : null;
  return (
    <View style={{ gap: 12 }}>
      <Text style={s.muted}>
        What you are paid per lesson for each subject and classroom you teach.
      </Text>
      {payRequestText ? (
        <Text accessibilityLabel="Your pay request" style={s.muted}>
          {payRequestText}
        </Text>
      ) : null}
      {subjects.length ? null : (
        <Text style={s.muted}>You have no subjects set up for booking yet.</Text>
      )}
      {subjects.map((subject) => (
        <RateRow
          key={subject.subjectId}
          orgId={orgId}
          name={subject.subject}
          rates={subject}
          fallback={subject.defaultRate}
          fallbackLabel="academy default"
          currency={currency}
          bounds={subject.rateBounds}
          onSubmit={(input) =>
            submitOwnTutorRate(orgId, {
              ...input,
              subjectId: subject.subjectId,
              reason: 'Tutor rate update',
            })
          }
          s={s}
        />
      ))}
      <Text style={s.sectionLabel}>Classroom rates</Text>
      <Text style={s.muted}>
        {classrooms.length
          ? 'A different rate for one classroom. It replaces your subject rate for that classroom from the date you choose.'
          : 'You are not teaching any one-to-one classrooms yet.'}
      </Text>
      {classrooms.map((classroom) => {
        const subject = subjects.find((item) => item.subjectId === classroom.subjectId);
        return (
          <RateRow
            key={classroom.classroomId}
            orgId={orgId}
            name={classroom.classroom}
            detail={[
              classroom.learnerDisplayName,
              classroom.subject,
              classroom.inBilling ? null : 'Not in billing yet',
            ]
              .filter(Boolean)
              .join(' · ')}
            rates={classroom}
            fallback={
              classroom.academyRate ??
              subject?.currentRate ??
              subject?.defaultRate ??
              null
            }
            fallbackLabel={
              classroom.academyRate ? 'agreed with the academy' : 'your subject rate'
            }
            currency={currency}
            bounds={classroom.rateBounds}
            onSubmit={(input) =>
              submitOwnClassroomRate(orgId, classroom.classroomId, {
                ...input,
                reason: 'Tutor classroom rate update',
              })
            }
            renderPreview={(input) => (
              <ClassroomRatePreview
                {...input}
                orgId={orgId}
                classroomId={classroom.classroomId}
                s={s}
              />
            )}
            s={s}
          />
        );
      })}
    </View>
  );
}

/** ADR-020: the tutor proposes their cancellation terms; the academy approves them. */
export function CancellationTermsSection({ orgId, s }: { orgId: string; s: Styles }) {
  const terms = useQuery({
    queryKey: ['tutor-cancellation-terms', orgId],
    queryFn: () => fetchOwnCancellationTerms(orgId),
  });
  if (terms.error) {
    return (
      <Text style={s.error}>
        {message(terms.error, 'Could not load your cancellation terms.')}
      </Text>
    );
  }
  if (!terms.data) return <CancellationTermsSkeleton />;
  return <CancellationTermsForm orgId={orgId} initial={terms.data} s={s} />;
}

function CancellationTermsForm({
  orgId,
  initial,
  s,
}: {
  orgId: string;
  initial: TutorCancellationTermsVM;
  s: Styles;
}) {
  const copy = TUTOR_CANCELLATION_TERMS_COPY;
  const queryClient = useQueryClient();
  const [terms, setTerms] = useState(initial);
  const start = terms.pending ?? terms.approved;
  const [allowance, setAllowance] = useState(
    String(start?.lateCancelAllowancePerMonth ?? 0),
  );
  const [lateMoves, setLateMoves] = useState(start?.lateMovesCount ?? false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');

  const submit = async () => {
    const perMonth = /^\d{1,2}$/.test(allowance.trim()) ? Number(allowance) : NaN;
    setNotice('');
    if (!(perMonth >= 0 && perMonth <= 10)) {
      setProblem('Enter a whole number from 0 to 10.');
      return;
    }
    setProblem('');
    setBusy(true);
    try {
      const saved = await submitOwnCancellationTerms(orgId, {
        lateCancelAllowancePerMonth: perMonth,
        lateMovesCount: lateMoves,
      });
      setTerms(saved);
      queryClient.setQueryData(['tutor-cancellation-terms', orgId], saved);
      setNotice('Sent to the academy for approval.');
    } catch (error) {
      setProblem(message(error, 'Could not send your cancellation terms.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <Text style={s.title}>{copy.title}</Text>
      <Text style={s.muted}>{copy.intro}</Text>
      <Text style={s.body}>
        {terms.approved
          ? `In force for new classes: ${copy.describe(terms.approved)}`
          : copy.academyDefault}
      </Text>
      {terms.pending ? (
        <Text style={s.body}>
          Waiting for the academy: {copy.describe(terms.pending)}
        </Text>
      ) : null}
      {terms.declined ? (
        <Text style={s.body}>
          Not approved: {copy.describe(terms.declined)} Reason: {terms.declined.reason}
        </Text>
      ) : null}
      <Text style={s.body}>{copy.allowance}</Text>
      <TextInput
        accessibilityLabel={copy.allowance}
        keyboardType="number-pad"
        maxLength={2}
        value={allowance}
        onChangeText={setAllowance}
        style={s.input}
      />
      <Text style={s.muted}>{copy.allowanceHelp}</Text>
      <View style={s.row}>
        <Text style={[s.body, { flex: 1 }]}>{copy.lateMoves}</Text>
        <Switch
          accessibilityLabel={copy.lateMoves}
          value={lateMoves}
          onValueChange={setLateMoves}
        />
      </View>
      <Text style={s.muted}>{copy.lateMovesHelp}</Text>
      {problem ? <Text style={s.error}>{problem}</Text> : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {notice}
        </Text>
      ) : null}
      <Button
        label="Send for approval"
        disabled={busy}
        onPress={() => void submit()}
        s={s}
      />
    </View>
  );
}

const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'availability', label: 'Availability' },
  { value: 'away', label: 'Away times' },
  { value: 'rates', label: 'Rates' },
  { value: 'cancellations', label: 'Cancellations' },
  { value: 'lessons', label: 'Lessons' },
  { value: 'extra', label: 'Extra lessons' },
  { value: 'new-class', label: 'New class' },
  { value: 'invite', label: 'Invite' },
];

/** Teaching (TASK-029, TASK-037, TASK-038 on mobile): availability, away times and rates. */
export default function TeachingScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const s = useMemo(() => makeBillingStyles(colors), [colors]);
  const { account } = useFamilyView();
  const orgId = (account?.org_id as string | undefined) ?? '';
  // A rate notice opens `?tab=rates`.
  const { tab: requested } = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(
    TABS.find((item) => item.value === requested)?.value ?? 'availability',
  );

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.nav}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={s.navBack}
        >
          <ChevronLeft size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.navTitle}>Teaching</Text>
      </View>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <View style={s.chips}>
          {TABS.map((item) => (
            <TouchableOpacity
              key={item.value}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: tab === item.value }}
              onPress={() => setTab(item.value)}
              style={[s.chip, tab === item.value && s.chipSelected]}
            >
              <Text style={s.chipText}>{item.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {orgId && tab === 'availability' ? (
          <AvailabilitySection orgId={orgId} s={s} />
        ) : null}
        {orgId && tab === 'away' ? <AwaySection orgId={orgId} s={s} /> : null}
        {orgId && tab === 'rates' ? <RatesSection orgId={orgId} s={s} /> : null}
        {orgId && tab === 'cancellations' ? (
          <CancellationTermsSection orgId={orgId} s={s} />
        ) : null}
        {orgId && tab === 'lessons' ? (
          <LessonTallySection
            orgId={orgId}
            s={s}
            include={(classroom) => classroom.role === 'tutor'}
          />
        ) : null}
        {orgId && tab === 'extra' ? <ExtraLessonsSection orgId={orgId} s={s} /> : null}
        {orgId && tab === 'new-class' ? <NewClassSection orgId={orgId} s={s} /> : null}
        {orgId && tab === 'invite' ? <TutorInviteSection orgId={orgId} s={s} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}
