'use client';

import { useState } from 'react';
import {
  CalendarClock,
  CircleCheck,
  Hourglass,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';
import type {
  TutorEarningLessonVM,
  TutorEarningsPeriodVM,
} from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  EARNING_KIND_LABELS,
  EARNING_STATUS_LABELS,
  monthLabel,
} from '@iconicedu/web/lib/billing/tutor-earnings.api';
import { StatusBadge, TeachingCard } from '../teaching/teaching-ui';

/** Lessons shown before "Show all". */
const SHOWN = 5;

const STATUS_TONES = {
  earned: 'done',
  pending: 'waiting',
  scheduled: 'upcoming',
  not_paid: 'closed',
} as const satisfies Record<TutorEarningLessonVM['status'], string>;

/** A billing date under its month, such as "Wed, Dec 2". */
const lessonDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** A month's estimated pay: what is ready, how the rest stands, then its lessons. */
export function EarningsPeriod({ period }: { period: TutorEarningsPeriodVM }) {
  const { totals } = period;
  const money = (amount: number) => formatMinor(amount, period.currency);
  const headingId = `period-${period.month}-${period.currency}`;
  const tiles: Array<[string, number]> = [
    ['Earned', totals.earnedMinor],
    ['Pending', totals.pendingMinor],
    ['Scheduled', totals.scheduledMinor],
    ['Waiting for family payment', totals.waitingMinor],
  ];
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-6">
      <div className="rounded-2xl border border-border/60 bg-card p-5 shadow-soft">
        <h2 id={headingId} className="text-xl font-semibold tracking-tight">
          {monthLabel(period.month)}
        </h2>
        <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="col-span-full rounded-xl bg-primary-subtle px-5 py-4">
            <dt className="text-sm font-medium text-primary">Payable</dt>
            <dd className="mt-1 text-3xl font-semibold tracking-tight tabular-nums">
              {money(totals.payableMinor)}
            </dd>
          </div>
          {tiles.map(([label, amount]) => (
            <div
              key={label}
              className="flex flex-col justify-between gap-1 rounded-xl bg-muted/50 px-4 py-3"
            >
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="text-base font-semibold wrap-anywhere tabular-nums sm:text-lg">
                {/* A long amount breaks after its currency, not inside the number. */}
                {money(amount).replace(/\u00a0/g, ' ')}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <LessonsCard
        icon={CircleCheck}
        title="Payable"
        lessons={period.payable}
        money={money}
      />
      <LessonsCard
        icon={Hourglass}
        title="Waiting for family payment"
        lessons={period.waitingForFamilyPayment}
        money={money}
      />
      <LessonsCard
        icon={CalendarClock}
        title="Pending, scheduled and not paid"
        lessons={period.other}
        money={money}
        showStatus
      />
      {period.adjustments.length > 0 && (
        <TeachingCard
          icon={SlidersHorizontal}
          title="Late adjustments"
          className="px-5 py-1"
        >
          <ul className="divide-y divide-border/60">
            {period.adjustments.map((item) => (
              <li
                key={item.key}
                className="flex items-start justify-between gap-4 py-3 text-sm"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">{item.learnerName ?? 'Lesson'}</p>
                  <p className="text-muted-foreground">
                    For {monthLabel(item.forMonth)} · {item.reason}
                  </p>
                </div>
                <p className="shrink-0 font-medium tabular-nums">
                  {money(item.deltaMinor)}
                </p>
              </li>
            ))}
          </ul>
        </TeachingCard>
      )}
    </section>
  );
}

function LessonsCard({
  icon,
  title,
  lessons,
  money,
  showStatus = false,
}: {
  icon: LucideIcon;
  title: string;
  lessons: TutorEarningLessonVM[];
  money: (amount: number) => string;
  /** Where the title doesn't already say how each lesson stands. */
  showStatus?: boolean;
}) {
  const [all, setAll] = useState(false);
  if (!lessons.length) return null;
  return (
    <TeachingCard
      icon={icon}
      title={title}
      description={`${lessons.length} ${lessons.length === 1 ? 'lesson' : 'lessons'}`}
      role="group"
      aria-label={title}
      className="px-5 py-1"
    >
      <ul className="divide-y divide-border/60">
        {(all ? lessons : lessons.slice(0, SHOWN)).map((lesson) => (
          <li
            key={lesson.key}
            className="flex items-start justify-between gap-4 py-3 text-sm"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium">{lesson.learnerName ?? 'Learner'}</p>
                {showStatus && (
                  <StatusBadge tone={STATUS_TONES[lesson.status]}>
                    {EARNING_STATUS_LABELS[lesson.status]}
                  </StatusBadge>
                )}
                {lesson.kind !== 'lesson' && (
                  <StatusBadge tone="closed">
                    {EARNING_KIND_LABELS[lesson.kind]}
                  </StatusBadge>
                )}
              </div>
              <p className="text-muted-foreground">
                {[
                  lessonDay(lesson.date),
                  lesson.subjectName,
                  `${lesson.minutes} min`,
                  lesson.familyPayment ? `family payment ${lesson.familyPayment}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {lesson.statusReason && (
                <p className="text-muted-foreground">{lesson.statusReason}</p>
              )}
            </div>
            <p className="shrink-0 font-medium tabular-nums">{money(lesson.payMinor)}</p>
          </li>
        ))}
      </ul>
      {lessons.length > SHOWN && (
        <div className="border-t border-border/60 py-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? 'Show fewer' : `Show all ${lessons.length}`}
          </Button>
        </div>
      )}
    </TeachingCard>
  );
}
