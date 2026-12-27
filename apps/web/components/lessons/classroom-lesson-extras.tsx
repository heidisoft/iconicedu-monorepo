'use client';

import * as React from 'react';
import { CalendarPlus, Sparkles } from 'lucide-react';
import {
  formatCalendarDate,
  LATE_CANCEL_ALLOWANCE_COPY,
  type FamilyMakeUpVM,
} from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import type { LessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';
import { formatLessonDay } from '@iconicedu/web/lib/lessons/lesson-format';
import { ExtraLessonDialog } from './extra-lesson-dialog';
import { LessonChangeDialog, type ChangeableLesson } from './lesson-change-dialog';
import { useLessonTimeZone } from './lesson-timezone';

type Booked = {
  familyId: string;
  enrollmentId: string;
  classroomTitle: string | null;
  learnerName: string | null;
  makeUps: FamilyMakeUpVM[];
};

/** The classes booked in this classroom by families whose billing the person manages. */
async function readBooked(api: LessonsApi, channelId: string): Promise<Booked[]> {
  const { families } = await api.myFamilies();
  const booked = await Promise.all(
    families
      .filter((family) => family.canManageBilling)
      .map(async ({ familyId }) => {
        const { classrooms } = await api.summary(familyId);
        return Promise.all(
          classrooms
            .filter(
              (row) => row.status === 'active' && row.channelIds?.includes(channelId),
            )
            .map(async ({ enrollmentId, classroomTitle, learnerName }) => ({
              familyId,
              enrollmentId,
              classroomTitle,
              learnerName,
              // Booking an extra lesson doesn't depend on this.
              makeUps: await api.makeUps(familyId, enrollmentId).catch(() => []),
            })),
        );
      }),
  );
  return booked.flat();
}

/**
 * Above a classroom's upcoming sessions, for the guardian who pays for it: choosing a
 * make-up time (#370) and booking one more lesson (ADR-025). This is the only place
 * for both (ADR-041). Shows nothing to anyone else.
 */
export function ClassroomLessonExtras({
  api,
  channelId,
  version,
  onChanged,
}: {
  api: LessonsApi;
  channelId: string;
  /** Goes up after a lesson changes: a cancellation can earn a make-up. */
  version: number;
  onChanged: (message: string) => void | Promise<void>;
}) {
  const timeZone = useLessonTimeZone();
  const [booked, setBooked] = React.useState<Booked[]>([]);
  const [extraFor, setExtraFor] = React.useState<Booked | null>(null);
  const [makeUp, setMakeUp] = React.useState<ChangeableLesson | null>(null);

  React.useEffect(() => {
    let live = true;
    readBooked(api, channelId).then(
      (rows) => live && setBooked(rows),
      // Not a family here, or booking is off for the academy: nothing to offer.
      () => live && setBooked([]),
    );
    return () => {
      live = false;
    };
  }, [api, channelId, version]);

  if (!booked.length) return null;
  return (
    <section aria-label="Make-ups and extra lessons" className="flex flex-col gap-2">
      {booked.flatMap((row) =>
        row.makeUps.map((item) => (
          <div
            key={`${row.enrollmentId}:${item.occurrenceKey}`}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-primary-subtle px-4 py-3"
          >
            <p className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-sm">
              <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>
                {LATE_CANCEL_ALLOWANCE_COPY.available(
                  formatLessonDay(item.startAt, new Date(), timeZone),
                  formatCalendarDate(item.makeUpBy),
                )}
              </span>
            </p>
            <Button
              size="sm"
              onClick={() =>
                setMakeUp({
                  role: 'family',
                  familyId: row.familyId,
                  enrollmentId: row.enrollmentId,
                  classroomTitle: row.classroomTitle,
                  learnerName: row.learnerName,
                  ...item,
                })
              }
            >
              Choose a make-up time
            </Button>
          </div>
        )),
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3">
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">
          To reschedule or cancel a session, open its ⋯ menu. Need one more lesson? Pick a
          time the tutor is free.
        </p>
        <div className="flex flex-wrap gap-2">
          {booked.map((row) => (
            <Button
              key={row.enrollmentId}
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => setExtraFor(row)}
            >
              <CalendarPlus aria-hidden className="size-4" />
              {booked.length > 1 && row.learnerName
                ? `Extra lesson for ${row.learnerName}`
                : 'Book an extra lesson'}
            </Button>
          ))}
        </div>
      </div>
      {extraFor ? (
        <ExtraLessonDialog
          api={api}
          familyId={extraFor.familyId}
          classroom={extraFor}
          onOpenChange={(open) => !open && setExtraFor(null)}
          onBooked={onChanged}
        />
      ) : null}
      {makeUp ? (
        <LessonChangeDialog
          lesson={makeUp}
          mode="makeup"
          ops={api}
          onOpenChange={(open) => !open && setMakeUp(null)}
          onChanged={onChanged}
        />
      ) : null}
    </section>
  );
}
