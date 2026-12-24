import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import {
  LESSON_TALLY_COPY,
  lessonTallyLines,
  lessonTallyMonth,
  type LessonTallyBucket,
  type LessonTallyClassroomVM,
  type LessonTallyGroup,
} from '@iconicedu/shared-types';
import { fetchMyLessonTally } from '@/lib/api/lesson-tally';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { useTheme } from '@/providers/theme-provider';

type Styles = ReturnType<typeof makeBillingStyles>;

const GROUPS: LessonTallyGroup[] = ['planned', 'outcome', 'moved', 'cancelled', 'madeUp'];

function todayLocal() {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function shiftMonth(from: string, months: number) {
  const [year, month] = from.split('-').map(Number) as [number, number];
  const index = year * 12 + (month - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
}

function monthLabel(from: string) {
  return new Date(`${from}T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function lessonTime(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(new Date(iso));
}

/**
 * ADR-032 §4 on mobile: a month of lesson counts per classroom, in the same
 * words as the web. Tapping a number lists its lessons.
 */
export function LessonTallySection({
  orgId,
  s,
  include,
  empty = 'No lessons this month.',
}: {
  orgId: string;
  s: Styles;
  include: (classroom: LessonTallyClassroomVM) => boolean;
  empty?: string;
}) {
  const { colors } = useTheme();
  const [period, setPeriod] = useState(() => lessonTallyMonth(todayLocal()));
  const tally = useQuery({
    queryKey: ['lesson-tally', orgId, period.from, period.to],
    queryFn: () => fetchMyLessonTally(orgId, period),
  });
  const move = (months: number) => {
    const from = shiftMonth(period.from, months);
    setPeriod({ from, to: shiftMonth(from, 1) });
  };
  const classrooms = tally.data?.classrooms.filter(include) ?? [];

  return (
    <View>
      <View style={[s.row, { alignItems: 'center' }]}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          onPress={() => move(-1)}
        >
          <ChevronLeft size={22} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.title}>{monthLabel(period.from)}</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Next month"
          onPress={() => move(1)}
        >
          <ChevronRight size={22} color={colors.text} />
        </TouchableOpacity>
      </View>
      {tally.error ? (
        <View>
          <Text style={s.error}>
            {tally.error instanceof Error
              ? tally.error.message
              : 'Lesson counts could not load.'}
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            style={s.secondaryButton}
            onPress={() => void tally.refetch()}
          >
            <Text style={s.secondaryButtonText}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : !tally.data ? (
        <Text style={s.muted}>Counting lessons…</Text>
      ) : classrooms.length ? (
        classrooms.map((classroom) => (
          <ClassroomTally
            key={classroom.enrollmentId}
            classroom={classroom}
            s={s}
            empty={empty}
          />
        ))
      ) : (
        <Text style={s.muted}>{empty}</Text>
      )}
    </View>
  );
}

function ClassroomTally({
  classroom,
  s,
  empty,
}: {
  classroom: LessonTallyClassroomVM;
  s: Styles;
  empty: string;
}) {
  const [open, setOpen] = useState<LessonTallyBucket | null>(null);
  const name = classroom.title ?? classroom.subject ?? 'Classroom';
  const people = [classroom.learnerName, classroom.tutorName].filter(Boolean).join(' · ');
  const groups = GROUPS.map((group) => ({
    group,
    lines: lessonTallyLines(classroom.counts, group),
  })).filter(({ lines }) => lines.length);
  const lessons = open
    ? classroom.lessons.filter((lesson) => lesson.buckets.includes(open))
    : [];

  return (
    <View style={s.card} accessibilityLabel={name}>
      <Text style={s.title}>{name}</Text>
      {people ? <Text style={s.muted}>{people}</Text> : null}
      {groups.length ? (
        groups.map(({ group, lines }) => (
          <View key={group}>
            <Text style={s.sectionLabel}>{LESSON_TALLY_COPY.groups[group]}</Text>
            <View style={s.chips}>
              {lines.map(({ bucket, label, value }) => (
                <TouchableOpacity
                  key={bucket}
                  accessibilityRole="button"
                  accessibilityLabel={`${value} ${label}`}
                  accessibilityState={{ selected: open === bucket }}
                  onPress={() => setOpen(open === bucket ? null : bucket)}
                  style={[s.chip, open === bucket && s.chipSelected]}
                >
                  <Text style={s.chipText}>{`${value} ${label}`}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ))
      ) : (
        <Text style={s.muted}>{empty}</Text>
      )}
      {open
        ? lessons.map((lesson) => (
            <Text
              key={`${lesson.scheduleId}|${lesson.occurrenceKey}|${lesson.startAt}`}
              style={s.body}
            >
              {lessonTime(lesson.startAt, classroom.timezone)}
            </Text>
          ))
        : null}
    </View>
  );
}
