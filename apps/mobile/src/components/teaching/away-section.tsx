import React, { useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Plane } from 'lucide-react-native';
import type {
  TutorAwayPeriodInput,
  TutorAwayPeriodVM,
  TutorAwayPreviewVM,
} from '@iconicedu/shared-types';
import { calendarDay } from '@/components/home/time-away-section';
import { AwayTimesSkeleton } from '@/components/skeletons';
import {
  createTutorAway,
  fetchTutorAwayPeriods,
  previewTutorAway,
  removeTutorAway,
  updateTutorAway,
} from '@/lib/api/tutor-booking';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import {
  describeAway,
  errorMessage,
  formatInZone,
  formatRangeInZone,
} from './teaching-format';
import {
  ActionStatus,
  Labelled,
  MomentField,
  TeachingButton,
  TeachingCard,
  TeachingStatus,
  useTeachingAction,
} from './teaching-ui';

const today = () => calendarDay(new Date());
const emptyForm = () => ({
  allDay: true,
  startDate: today(),
  endDate: today(),
  startTime: '09:00',
  endTime: '17:00',
  reason: '',
});
type Form = ReturnType<typeof emptyForm>;

const toInput = ({ allDay, ...form }: Form): TutorAwayPeriodInput => ({
  allDay,
  startDate: form.startDate,
  endDate: form.endDate,
  ...(allDay ? {} : { startTime: form.startTime, endTime: form.endTime }),
  reason: form.reason.trim() || null,
});

/** TASK-038: the tutor's own away periods, previewed before saving. */
export function AwaySection({ orgId, s }: { orgId: string; s: BookingStyles }) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const periods = useQuery({
    queryKey: ['tutor-away', orgId],
    queryFn: () => fetchTutorAwayPeriods(orgId),
  });
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<TutorAwayPeriodVM | null>(null);
  const [preview, setPreview] = useState<TutorAwayPreviewVM>();
  const action = useTeachingAction();
  const { busy } = action;

  const update = (patch: Partial<Form>) => {
    setForm((current) => {
      const next = { ...current, ...patch };
      // The last day follows the first, so it is never before it.
      return next.endDate < next.startDate ? { ...next, endDate: next.startDate } : next;
    });
    setPreview(undefined);
    action.clear();
  };
  const reset = () => {
    setForm(emptyForm());
    setEditing(null);
    setPreview(undefined);
  };
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tutor-away', orgId] }),
      queryClient.invalidateQueries({ queryKey: ['tutor-calendar', orgId] }),
    ]);

  const check = () =>
    void action.run(
      'form',
      async () => setPreview(await previewTutorAway(orgId, toInput(form))),
      'Could not check that time.',
    );
  const save = () =>
    void action.run(
      'form',
      async () => {
        if (editing) await updateTutorAway(orgId, editing.id, toInput(form));
        else await createTutorAway(orgId, toInput(form));
        reset();
        await refresh();
        return editing ? 'Away time updated.' : 'Away time added.';
      },
      'Could not save your away time.',
    );
  const remove = (period: TutorAwayPeriodVM) =>
    void action.run(
      'list',
      async () => {
        await removeTutorAway(orgId, period.id);
        if (editing?.id === period.id) reset();
        await refresh();
        return 'Away time removed.';
      },
      'Could not remove that away time.',
    );
  const edit = (period: TutorAwayPeriodVM) => {
    action.clear();
    setEditing(period);
    setPreview(undefined);
    setForm({
      ...emptyForm(),
      allDay: period.allDay,
      startDate: period.startDate,
      endDate: period.endDate,
      ...(period.startTime ? { startTime: period.startTime } : {}),
      ...(period.endTime ? { endTime: period.endTime } : {}),
      reason: period.reason ?? '',
    });
  };

  // A period that has already begun keeps its first day.
  const earliest = editing && editing.startDate < today() ? editing.startDate : today();
  const timezone = periods.data?.timezone;

  return (
    <>
      <TeachingCard
        icon={Plane}
        title={editing ? 'Change away time' : 'Add away time'}
        description={`Only you and staff see your reason.${
          timezone ? ` Times are in ${timezone}.` : ''
        }`}
        s={s}
      >
        <View>
          <View style={[s.row, { minHeight: 44 }]}>
            <Text style={s.body}>All day</Text>
            <Switch
              accessibilityLabel="All day"
              value={form.allDay}
              trackColor={{ false: colors.switchTrackOff, true: colors.primary }}
              style={{ alignSelf: 'center' }}
              onValueChange={(allDay) => update({ allDay })}
            />
          </View>
          <MomentField
            label={form.allDay ? 'First day' : 'Start date'}
            mode="date"
            value={form.startDate}
            minimum={earliest}
            onChange={(startDate) => update({ startDate })}
            s={s}
          />
          {form.allDay ? null : (
            <MomentField
              label="Start time"
              mode="time"
              value={form.startTime}
              onChange={(startTime) => update({ startTime })}
              s={s}
            />
          )}
          <MomentField
            label={form.allDay ? 'Last day' : 'End date'}
            mode="date"
            value={form.endDate}
            minimum={form.startDate}
            onChange={(endDate) => update({ endDate })}
            s={s}
          />
          {form.allDay ? null : (
            <MomentField
              label="End time"
              mode="time"
              value={form.endTime}
              onChange={(endTime) => update({ endTime })}
              s={s}
            />
          )}
        </View>
        <Labelled label="Reason (optional, private)" s={s}>
          <TextInput
            accessibilityLabel="Reason (optional, private)"
            value={form.reason}
            maxLength={500}
            placeholder="Vacation"
            placeholderTextColor={colors.textMuted}
            onChangeText={(reason) => update({ reason })}
            style={s.input}
          />
        </Labelled>
        {preview ? (
          <View style={s.inset}>
            <Text style={[s.body, { fontWeight: '600' }]}>
              {formatRangeInZone(preview.startAt, preview.endAt, preview.timezone)}
            </Text>
            {preview.activeHolds.length ? (
              <Text accessibilityRole="alert" style={[s.muted, { color: colors.red }]}>
                A family is holding{' '}
                {preview.activeHolds.length === 1
                  ? 'a time'
                  : `${preview.activeHolds.length} times`}{' '}
                with you in this period. Try again after the hold ends, or ask staff to
                release it.
              </Text>
            ) : null}
            {preview.affectedLessons.length ? (
              <>
                <Text style={s.body}>
                  These booked classes stay booked. Staff will move or cancel them with
                  the families:
                </Text>
                {preview.affectedLessons.map((lesson) => (
                  <Text key={`${lesson.startAt}-${lesson.title}`} style={s.muted}>
                    {lesson.title}, {formatInZone(lesson.startAt, preview.timezone)}
                  </Text>
                ))}
              </>
            ) : (
              <Text style={s.muted}>No booked classes in this time.</Text>
            )}
          </View>
        ) : null}
        <ActionStatus action={action} from="form" />
        {preview ? (
          <TeachingButton
            label={editing ? 'Save changes' : 'Add away time'}
            disabled={busy || !preview.canSave}
            onPress={save}
            s={s}
          />
        ) : (
          <TeachingButton label="Check this time" disabled={busy} onPress={check} s={s} />
        )}
        {editing ? (
          <View style={{ alignItems: 'center' }}>
            <TeachingButton
              kind="small"
              label="Cancel edit"
              disabled={busy}
              onPress={reset}
              s={s}
            />
          </View>
        ) : null}
      </TeachingCard>

      {periods.data ? (
        <TeachingCard icon={CalendarClock} title="Upcoming" s={s}>
          <ActionStatus action={action} from="list" />
          {periods.data.periods.length ? null : (
            <Text style={s.muted}>No upcoming away times.</Text>
          )}
          {periods.data.periods.map((period) => (
            <View key={period.id} style={s.historyRow}>
              <Text style={[s.body, { fontWeight: '600' }]}>{describeAway(period)}</Text>
              {period.reason ? <Text style={s.muted}>{period.reason}</Text> : null}
              <View style={[s.inline, { paddingTop: 6 }]}>
                <TeachingButton
                  kind="small"
                  label="Edit"
                  disabled={busy}
                  onPress={() => edit(period)}
                  s={s}
                />
                <TeachingButton
                  kind="small"
                  label="Remove"
                  disabled={busy}
                  onPress={() => remove(period)}
                  s={s}
                />
              </View>
            </View>
          ))}
        </TeachingCard>
      ) : periods.error ? (
        <TeachingStatus
          error={errorMessage(periods.error, 'Could not load your away times.')}
        />
      ) : (
        <AwayTimesSkeleton />
      )}
    </>
  );
}
