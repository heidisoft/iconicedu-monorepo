'use client';

import * as React from 'react';
import Link from 'next/link';
import { CalendarDays, Plus, Sparkles } from 'lucide-react';
import {
  formatCalendarDate,
  LATE_CANCEL_ALLOWANCE_COPY,
  type FamilyMakeUpVM,
  type MyLessonVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@iconicedu/ui-web';
import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';
import { LessonActions } from '@iconicedu/web/components/lessons/lesson-actions';
import {
  LessonChangeDialog,
  type ChangeableLesson,
} from '@iconicedu/web/components/lessons/lesson-change-dialog';
import type { familyBillingApi } from '@iconicedu/web/lib/billing/family-billing.api';
import { formatLessonTime, groupByDay } from '@iconicedu/web/lib/lessons/lesson-format';
import { useLessonTimeZone } from '@iconicedu/web/components/lessons/lesson-timezone';
import { LessonRowsSkeleton } from './billing-skeleton';
import { ExtraLessonDialog } from './extra-lesson-dialog';

type FamilyBillingApi = ReturnType<typeof familyBillingApi>;

const FIRST_LESSONS = 6;

type Classroom = {
  enrollmentId: string;
  classroomTitle: string | null;
  learnerName?: string | null;
};

/**
 * The family's next lessons on Billing (TASK-022): each one can be rescheduled
 * or cancelled after its terms are shown, and a forgiven late cancellation can
 * be rebooked (#370). The same actions are on the calendar and in the classroom.
 */
export function FamilyUpcomingLessons({
  api,
  familyId,
  classrooms,
  calendarHref,
  refreshBilling,
}: {
  api: FamilyBillingApi;
  familyId: string;
  classrooms: Classroom[];
  calendarHref: string;
  refreshBilling: () => Promise<void>;
}) {
  const [lessons, setLessons] = React.useState<MyLessonVM[] | null>(null);
  const [makeUps, setMakeUps] = React.useState<
    Array<FamilyMakeUpVM & { enrollmentId: string }>
  >([]);
  const [failed, setFailed] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [makeUp, setMakeUp] = React.useState<ChangeableLesson | null>(null);
  const [extraFor, setExtraFor] = React.useState<Classroom | null>(null);
  const enrollmentIds = classrooms.map((classroom) => classroom.enrollmentId).join(',');

  const load = React.useCallback(async () => {
    try {
      const [mine, open] = await Promise.all([
        api.myLessons(),
        Promise.all(
          classrooms.map(async (classroom) =>
            (await api.makeUps(familyId, classroom.enrollmentId)).map((item) => ({
              ...item,
              enrollmentId: classroom.enrollmentId,
            })),
          ),
        ),
      ]);
      setLessons(
        mine.lessons.filter(
          (lesson) => lesson.role === 'family' && lesson.familyId === familyId,
        ),
      );
      setMakeUps(open.flat());
      setFailed(false);
    } catch {
      setFailed(true);
      setLessons((current) => current ?? []);
    }
    // Reloads when the family or its classrooms change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, familyId, enrollmentIds]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const changed = async (text: string) => {
    setMessage(text);
    await Promise.all([load(), refreshBilling()]);
  };

  const classroomOf = (enrollmentId: string) =>
    classrooms.find((classroom) => classroom.enrollmentId === enrollmentId);
  const shown = showAll ? (lessons ?? []) : (lessons ?? []).slice(0, FIRST_LESSONS);
  const timeZone = useLessonTimeZone();
  const days = groupByDay(shown, new Date(), timeZone);

  return (
    <Card role="region" aria-label="Upcoming lessons">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle>Upcoming lessons</CardTitle>
          <CardDescription>
            Reschedule or cancel a lesson here, on the calendar or in its classroom.
          </CardDescription>
        </div>
        <Button asChild size="sm" variant="outline" className="shrink-0 gap-1.5">
          <Link href={calendarHref}>
            <CalendarDays className="size-4" />
            Calendar
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {makeUps.map((item) => {
          const classroom = classroomOf(item.enrollmentId);
          return (
            <div
              key={`${item.enrollmentId}:${item.occurrenceKey}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-primary-subtle px-4 py-3"
            >
              <p className="flex items-start gap-2 text-sm">
                <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
                <span>
                  {classroom?.classroomTitle ? `${classroom.classroomTitle}: ` : ''}
                  {LATE_CANCEL_ALLOWANCE_COPY.available(
                    new Date(item.startAt).toLocaleDateString(),
                    formatCalendarDate(item.makeUpBy),
                  )}
                </span>
              </p>
              <Button
                size="sm"
                onClick={() =>
                  setMakeUp({
                    role: 'family',
                    familyId,
                    enrollmentId: item.enrollmentId,
                    occurrenceKey: item.occurrenceKey,
                    startAt: item.startAt,
                    endAt: item.endAt,
                    classroomTitle: classroom?.classroomTitle ?? null,
                    learnerName: classroom?.learnerName ?? null,
                    makeUpBy: item.makeUpBy,
                  })
                }
              >
                Choose a make-up time
              </Button>
            </div>
          );
        })}

        {lessons === null ? (
          <LoadingRegion label="Loading lessons…" className="gap-3">
            <LessonRowsSkeleton />
          </LoadingRegion>
        ) : failed ? (
          <div className="flex items-center justify-between gap-4 text-sm">
            <span className="text-muted-foreground">Could not load your lessons.</span>
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : lessons.length === 0 ? (
          <p className="text-sm text-muted-foreground">No lessons in the next 60 days.</p>
        ) : (
          <ol className="flex flex-col gap-4">
            {days.map((day) => (
              <li key={day.key} className="flex flex-col gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {day.label}
                </p>
                <ul className="flex flex-col gap-2">
                  {day.items.map((lesson) => (
                    <li
                      key={`${lesson.enrollmentId}:${lesson.occurrenceKey}`}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border bg-card px-4 py-3"
                    >
                      <div className="flex min-w-[5.5rem] flex-col">
                        <span className="text-sm font-semibold">
                          {formatLessonTime(lesson.startAt, timeZone)}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          to {formatLessonTime(lesson.endAt, timeZone)}
                        </span>
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="flex items-center gap-2 truncate text-sm font-medium">
                          {lesson.classroomTitle ?? 'Lesson'}
                          {lesson.moved ? (
                            <Badge variant="outline" className="rounded-full text-[10px]">
                              Moved
                            </Badge>
                          ) : null}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {[
                            lesson.learnerName,
                            lesson.tutorName && `with ${lesson.tutorName}`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                      <LessonActions
                        lesson={lesson}
                        ops={api}
                        layout="card"
                        onChanged={changed}
                      />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}

        {lessons && lessons.length > FIRST_LESSONS ? (
          <Button
            variant="link"
            className="self-start px-0"
            onClick={() => setShowAll((open) => !open)}
          >
            {showAll ? 'Show fewer' : `Show all ${lessons.length} lessons`}
          </Button>
        ) : null}
        {classrooms.length ? (
          <div className="flex flex-wrap gap-2">
            {classrooms.map((classroom) => (
              <Button
                key={classroom.enrollmentId}
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setExtraFor(classroom)}
              >
                <Plus className="size-4" />
                {classrooms.length > 1 && classroom.classroomTitle
                  ? `Extra lesson: ${classroom.classroomTitle}`
                  : 'Book an extra lesson'}
              </Button>
            ))}
          </div>
        ) : null}
        <p role="status" className="text-sm font-medium text-primary empty:hidden">
          {message}
        </p>
      </CardContent>
      {extraFor ? (
        <ExtraLessonDialog
          api={api}
          familyId={familyId}
          classroom={extraFor}
          onOpenChange={(open) => !open && setExtraFor(null)}
          onBooked={changed}
        />
      ) : null}
      {makeUp ? (
        <LessonChangeDialog
          lesson={makeUp}
          mode="makeup"
          ops={api}
          onOpenChange={(open) => !open && setMakeUp(null)}
          onChanged={changed}
        />
      ) : null}
    </Card>
  );
}
