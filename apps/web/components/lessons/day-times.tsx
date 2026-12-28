'use client';

import * as React from 'react';
import {
  addDaysToDate,
  DAYS_SHOWN,
  daysOfTimes,
  getLocalDate,
  isValidTimezone,
  weeksOfTimes,
} from '@iconicedu/utils';

import { Button, ChevronLeft, ChevronRight } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  formatLessonMoment,
  formatLessonTime,
} from '@iconicedu/web/lib/lessons/lesson-format';

type Time = { startAt: string };

const zoneOf = (timeZone?: string | null) =>
  timeZone && isValidTimezone(timeZone)
    ? timeZone
    : Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Today's date in the display timezone. */
const todayIn = (timeZone: string) => {
  const now = new Date().toISOString();
  return getLocalDate(now, timeZone) ?? now.slice(0, 10);
};

/**
 * ADR-042 §7: seven days in a row; choosing one shows its times by part of the day.
 * Days with nothing free are shown but can't be chosen.
 */
export function DayTimes<T extends Time>({
  times,
  from,
  today: givenToday,
  timeZone,
  disabled = false,
  onEarlier,
  onLater,
  timesClassName = 'flex flex-wrap gap-2',
  renderTime,
  empty = <p className="text-sm text-muted-foreground">No free times in these 7 days.</p>,
}: {
  times: readonly T[];
  /** The first day shown, YYYY-MM-DD in the display timezone. */
  from?: string;
  /** Today, when it isn't today in `timeZone`. */
  today?: string;
  timeZone?: string | null;
  disabled?: boolean;
  /** Null when there is nowhere to go; leave both out for no arrows. */
  onEarlier?: (() => void) | null;
  onLater?: (() => void) | null;
  timesClassName?: string;
  renderTime: (time: T) => React.ReactNode;
  empty?: React.ReactNode;
}) {
  const zone = zoneOf(timeZone);
  const today = givenToday ?? todayIn(zone);
  const days = daysOfTimes(times, { from: from ?? today, today, timeZone: zone });
  const [picked, setPicked] = React.useState<string | null>(null);
  const open =
    days.find((day) => day.date === picked && day.items.length) ??
    days.find((day) => day.items.length);
  const paged = onEarlier !== undefined || onLater !== undefined;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-1">
        {paged ? (
          <Button
            size="icon"
            variant="ghost"
            aria-label="Previous 7 days"
            disabled={disabled || !onEarlier}
            onClick={() => onEarlier?.()}
          >
            <ChevronLeft className="size-4" />
          </Button>
        ) : null}
        <div role="group" aria-label="Day" className="grid flex-1 grid-cols-7 gap-1">
          {days.map((day) => {
            const active = day.date === open?.date;
            const count = day.items.length;
            return (
              <button
                key={day.date}
                type="button"
                aria-pressed={active}
                aria-label={`${day.label}, ${
                  count ? `${count} ${count === 1 ? 'time' : 'times'}` : 'no times'
                }`}
                disabled={!count}
                onClick={() => setPicked(day.date)}
                className={cn(
                  'flex min-w-0 cursor-pointer flex-col items-center gap-0.5 rounded-xl border border-transparent px-1 py-2 text-center transition-colors outline-none',
                  'focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : count
                      ? 'border-border hover:bg-muted'
                      : 'cursor-default text-muted-foreground opacity-50',
                )}
              >
                <span className="text-xs">
                  {day.date === today ? 'Today' : day.weekday}
                </span>
                <span className="text-base font-semibold tabular-nums">
                  {day.dayOfMonth}
                </span>
              </button>
            );
          })}
        </div>
        {paged ? (
          <Button
            size="icon"
            variant="ghost"
            aria-label="Next 7 days"
            disabled={disabled || !onLater}
            onClick={() => onLater?.()}
          >
            <ChevronRight className="size-4" />
          </Button>
        ) : null}
      </div>
      {open ? (
        <div className="flex flex-col gap-3" aria-live="polite">
          <p className="text-sm font-semibold">{open.label}</p>
          {open.periods.map((group) => (
            <div key={group.period} className="flex flex-col gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">{group.label}</p>
              <div
                role="group"
                aria-label={`${open.label}, ${group.label.toLowerCase()}`}
                className={timesClassName}
              >
                {group.items.map(renderTime)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        empty
      )}
    </div>
  );
}

/** Every open time at once, a week of days at a time: moving a lesson or adding one. */
export function LessonTimePicker({
  times,
  timeZone,
  selected,
  onSelect,
}: {
  times: readonly Time[];
  timeZone?: string | null;
  selected: string | null;
  onSelect: (startAt: string) => void;
}) {
  const zone = zoneOf(timeZone);
  const today = todayIn(zone);
  const weeks = weeksOfTimes(times, { today, timeZone: zone });
  const paged = weeks.count > 1;
  const [week, setWeek] = React.useState(weeks.first);
  return (
    <DayTimes
      times={times}
      timeZone={timeZone}
      from={addDaysToDate(today, week * DAYS_SHOWN)}
      onEarlier={paged ? (week > 0 ? () => setWeek(week - 1) : null) : undefined}
      onLater={
        paged ? (week < weeks.count - 1 ? () => setWeek(week + 1) : null) : undefined
      }
      renderTime={({ startAt }) => (
        <Button
          key={startAt}
          size="sm"
          variant={startAt === selected ? 'default' : 'outline'}
          aria-pressed={startAt === selected}
          aria-label={formatLessonMoment(startAt, new Date(), timeZone)}
          onClick={() => onSelect(startAt)}
        >
          {formatLessonTime(startAt, timeZone)}
        </Button>
      )}
    />
  );
}
