'use client';

import * as React from 'react';
import {
  OFFER_COPY,
  type ExtraLessonOptionsVM,
  type ExtraLessonResultVM,
} from '@iconicedu/shared-types';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Loader2,
} from '@iconicedu/ui-web';
import {
  formatMinor,
  type familyBillingApi,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { formatLessonTime, groupByDay } from '@iconicedu/web/lib/lessons/lesson-format';
import { useLessonTimeZone } from '@iconicedu/web/components/lessons/lesson-timezone';

type FamilyBillingApi = ReturnType<typeof familyBillingApi>;

/** What the family reads once an extra lesson is booked (ADR-025). */
export function extraLessonBookedText(result: ExtraLessonResultVM) {
  return OFFER_COPY.extraLessonBooked(result, (minor) =>
    formatMinor(minor, result.currency),
  );
}

/**
 * ADR-025: book one more lesson on a weekly class, at a time the tutor is free.
 * It joins the class calendar and is paid like the weekly lessons.
 */
export function ExtraLessonDialog({
  api,
  familyId,
  classroom,
  onOpenChange,
  onBooked,
}: {
  api: FamilyBillingApi;
  familyId: string;
  classroom: {
    enrollmentId: string;
    classroomTitle: string | null;
    learnerName?: string | null;
  };
  onOpenChange: (open: boolean) => void;
  onBooked: (text: string) => Promise<void> | void;
}) {
  const timeZone = useLessonTimeZone();
  const [loaded, setLoaded] = React.useState<
    | { kind: 'loading' }
    | { kind: 'error'; message: string }
    | { kind: 'ready'; data: ExtraLessonOptionsVM }
  >({ kind: 'loading' });
  const [selected, setSelected] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const [operationKey] = React.useState(() => crypto.randomUUID());

  React.useEffect(() => {
    let live = true;
    api
      .extraLessonOptions(familyId, classroom.enrollmentId)
      .then((data) => live && setLoaded({ kind: 'ready', data }))
      .catch(
        () =>
          live &&
          setLoaded({ kind: 'error', message: 'Could not load times. Try again later.' }),
      );
    return () => {
      live = false;
    };
  }, [api, familyId, classroom.enrollmentId]);

  const book = async () => {
    if (!selected) return;
    setSaving(true);
    setError('');
    try {
      const result = await api.bookExtraLesson(familyId, classroom.enrollmentId, {
        startAt: selected,
        operationKey,
      });
      await onBooked(extraLessonBookedText(result));
      onOpenChange(false);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'Could not book the lesson. Choose another time.',
      );
    } finally {
      setSaving(false);
    }
  };

  const who = [classroom.classroomTitle, classroom.learnerName]
    .filter(Boolean)
    .join(' · ');
  const data = loaded.kind === 'ready' ? loaded.data : null;
  const days = data ? groupByDay(data.options, new Date(), timeZone) : [];

  return (
    <Dialog open onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-lg gap-5">
        <DialogHeader>
          <DialogTitle>Book an extra lesson</DialogTitle>
          <DialogDescription>
            {who ? `${who} · ` : ''}One more lesson with the same tutor, paid like your
            weekly lessons.
          </DialogDescription>
        </DialogHeader>
        {loaded.kind === 'loading' ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Finding times…
          </p>
        ) : loaded.kind === 'error' ? (
          <p role="alert" className="text-sm text-destructive">
            {loaded.message}
          </p>
        ) : data?.unavailable ? (
          <p className="text-sm text-muted-foreground">
            {OFFER_COPY.extraLessonUnavailable[data.unavailable]}
          </p>
        ) : !data?.options.length ? (
          <p className="text-sm text-muted-foreground">
            No free times in the next four weeks.
          </p>
        ) : (
          <div className="flex max-h-80 flex-col gap-4 overflow-y-auto">
            {data.monthlyOffer ? (
              <p className="rounded-xl bg-success/10 px-4 py-3 text-sm">
                {OFFER_COPY.extraLessonMonthly(data.monthlyOffer)}
              </p>
            ) : null}
            {days.map((day) => (
              <div key={day.key} className="flex flex-col gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {day.label}
                </p>
                <div className="flex flex-wrap gap-2" role="group" aria-label={day.label}>
                  {day.items.map((option) => (
                    <Button
                      key={option.startAt}
                      size="sm"
                      variant={selected === option.startAt ? 'default' : 'outline'}
                      aria-pressed={selected === option.startAt}
                      onClick={() => setSelected(option.startAt)}
                    >
                      {formatLessonTime(option.startAt, timeZone)}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            Not now
          </Button>
          <Button disabled={!selected || saving} onClick={() => void book()}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Book this time
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
