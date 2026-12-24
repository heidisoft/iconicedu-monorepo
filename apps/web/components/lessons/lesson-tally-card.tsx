'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  LESSON_TALLY_COPY,
  lessonTallyLines,
  lessonTallyMonth,
  type LessonTallyBucket,
  type LessonTallyClassroomVM,
  type LessonTallyGroup,
  type LessonTallyVM,
} from '@iconicedu/shared-types';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@iconicedu/ui-web';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLessonTimeZone } from './lesson-timezone';

const GROUPS: LessonTallyGroup[] = ['planned', 'outcome', 'moved', 'cancelled', 'madeUp'];

function todayLocal() {
  return new Intl.DateTimeFormat('en-CA').format(new Date());
}

function shiftMonth(from: string, months: number) {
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

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; tally: LessonTallyVM };

/**
 * ADR-032 §4: a month of lesson counts per classroom, in the words families,
 * tutors and staff all see. Each number opens the lessons behind it.
 */
export function LessonTallyCard({
  title = 'Lessons',
  description,
  load,
  include,
  empty = 'No lessons this month.',
}: {
  title?: string;
  description?: string;
  load: (period: { from: string; to: string }) => Promise<LessonTallyVM>;
  /** Which classrooms this place shows, such as only the ones the viewer teaches. */
  include?: (classroom: LessonTallyClassroomVM) => boolean;
  empty?: string;
}) {
  const [period, setPeriod] = useState(() => lessonTallyMonth(todayLocal()));
  const [state, setState] = useState<State>({ kind: 'loading' });

  const read = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      setState({ kind: 'ready', tally: await load(period) });
    } catch (error) {
      setState({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Lesson counts could not load.',
      });
    }
  }, [load, period]);

  useEffect(() => {
    void read();
  }, [read]);

  const move = (months: number) => {
    const from = shiftMonth(period.from, months);
    setPeriod({ from, to: shiftMonth(from, 1) });
  };

  const classrooms =
    state.kind === 'ready'
      ? state.tally.classrooms.filter((classroom) =>
          include ? include(classroom) : true,
        )
      : [];

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
        <div className="space-y-1">
          <CardTitle>{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Previous month"
            onClick={() => move(-1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="min-w-32 text-center text-sm font-medium" aria-live="polite">
            {monthLabel(period.from)}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Next month"
            onClick={() => move(1)}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {state.kind === 'loading' ? (
          <p className="text-sm text-muted-foreground">Counting lessons…</p>
        ) : state.kind === 'error' ? (
          <div className="flex items-center justify-between gap-2 text-sm" role="alert">
            <span>{state.message}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void read()}>
              Try again
            </Button>
          </div>
        ) : classrooms.length ? (
          classrooms.map((classroom) => (
            <ClassroomTally
              key={classroom.enrollmentId}
              classroom={classroom}
              empty={empty}
            />
          ))
        ) : (
          <p className="text-sm text-muted-foreground">{empty}</p>
        )}
      </CardContent>
    </Card>
  );
}

function ClassroomTally({
  classroom,
  empty,
}: {
  classroom: LessonTallyClassroomVM;
  empty: string;
}) {
  const viewerZone = useLessonTimeZone();
  const timeZone = viewerZone ?? classroom.timezone;
  const [open, setOpen] = useState<LessonTallyBucket | null>(null);
  const groups = GROUPS.map((group) => ({
    group,
    lines: lessonTallyLines(classroom.counts, group),
  })).filter(({ lines }) => lines.length);
  const people = [classroom.learnerName, classroom.tutorName].filter(Boolean).join(' · ');
  const lessons = open
    ? classroom.lessons.filter((lesson) => lesson.buckets.includes(open))
    : [];

  return (
    <section
      className="space-y-2 rounded-lg border p-3"
      aria-label={classroom.title ?? classroom.subject ?? 'Classroom'}
    >
      <div>
        <p className="font-medium">
          {classroom.title ?? classroom.subject ?? 'Classroom'}
        </p>
        {people ? <p className="text-xs text-muted-foreground">{people}</p> : null}
      </div>
      {groups.length ? (
        <dl className="grid gap-2 sm:grid-cols-[8rem_1fr]">
          {groups.map(({ group, lines }) => (
            <div key={group} className="contents">
              <dt className="text-sm text-muted-foreground">
                {LESSON_TALLY_COPY.groups[group]}
              </dt>
              <dd className="flex flex-wrap gap-1.5">
                {lines.map(({ bucket, label, value }) => (
                  <Button
                    key={bucket}
                    type="button"
                    size="sm"
                    variant={open === bucket ? 'default' : 'outline'}
                    aria-pressed={open === bucket}
                    onClick={() => setOpen(open === bucket ? null : bucket)}
                  >
                    <span className="font-semibold tabular-nums">{value}</span>
                    <span className="ml-1.5 font-normal">{label}</span>
                  </Button>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
      {open ? (
        <ul
          className="space-y-1 border-t pt-2 text-sm"
          aria-label={LESSON_TALLY_COPY.buckets[open]}
        >
          {lessons.map((lesson) => (
            <li key={`${lesson.scheduleId}|${lesson.occurrenceKey}|${lesson.startAt}`}>
              {lessonTime(lesson.startAt, timeZone)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
