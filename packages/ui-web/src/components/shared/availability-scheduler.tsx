'use client';

import * as React from 'react';
import { Moon, Sun } from 'lucide-react';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  DAY_KEYS,
  DayAvailability,
  DayKey,
  EMPTY_DAY_AVAILABILITY,
  type TutorBusyHourVM,
  type TutorBusyKind,
} from '@iconicedu/shared-types';

const BUSY_LABELS: Record<TutorBusyKind, string> = {
  lesson: 'Class',
  hold: 'Held',
  away: 'Away',
  closure: 'Closed',
};

const MORNING_HOURS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AFTERNOON_HOURS = [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];

const DAY_OPTIONS = DAY_KEYS.map((key) => ({ key, label: key }));

type AvailabilitySchedulerProps = {
  value?: DayAvailability;
  onChange?: (value: DayAvailability) => void;
  /**
   * Read-only busy hours for one week (existing classes, holds, away time and
   * closures), shown over the editable availability. They do not change it.
   */
  busyHours?: readonly TutorBusyHourVM[];
};

export function AvailabilityScheduler({
  value,
  onChange,
  busyHours,
}: AvailabilitySchedulerProps) {
  const [selectedDay, setSelectedDay] = React.useState<DayKey>('Mon');
  const [availability, setAvailability] = React.useState<DayAvailability>(
    value ?? EMPTY_DAY_AVAILABILITY,
  );

  React.useEffect(() => {
    setAvailability(value ?? EMPTY_DAY_AVAILABILITY);
  }, [value]);

  const updateAvailability = React.useCallback(
    (next: DayAvailability) => {
      setAvailability(next);
      onChange?.(next);
    },
    [onChange],
  );

  const toggleHour = React.useCallback(
    (hour: number) => {
      const dayHours = availability[selectedDay] ?? [];
      const nextHours = dayHours.includes(hour)
        ? dayHours.filter((item) => item !== hour)
        : [...dayHours, hour].sort((a, b) => a - b);
      updateAvailability({
        ...availability,
        [selectedDay]: nextHours,
      });
    },
    [availability, selectedDay, updateAvailability],
  );

  const isHourSelected = React.useCallback(
    (hour: number) => availability[selectedDay]?.includes(hour) ?? false,
    [availability, selectedDay],
  );

  const getDayIndicator = React.useCallback(
    (day: DayKey) => {
      const hours = availability[day] ?? [];
      const morningCount = hours.filter((hour) => hour < 12).length;
      const afternoonCount = hours.filter((hour) => hour >= 12).length;
      return { morning: morningCount, afternoon: afternoonCount };
    },
    [availability],
  );

  const busyByHour = React.useMemo(() => {
    const map = new Map<number, TutorBusyKind[]>();
    for (const cell of busyHours ?? []) {
      if (cell.day === selectedDay) map.set(cell.hour, cell.kinds);
    }
    return map;
  }, [busyHours, selectedDay]);
  const busyDays = React.useMemo(
    () => new Set((busyHours ?? []).map((cell) => cell.day)),
    [busyHours],
  );

  const renderHour = (hour: number, group: string) => {
    const selected = isHourSelected(hour);
    const busy = busyByHour.get(hour);
    const busyLabel = busy?.map((kind) => BUSY_LABELS[kind]).join(', ');
    return (
      <button
        key={`${group}-${hour}`}
        type="button"
        aria-pressed={selected}
        aria-label={`${formatHour(hour)}${busyLabel ? ` (busy: ${busyLabel})` : ''}`}
        title={busyLabel ? `Busy: ${busyLabel}` : undefined}
        data-busy={busy ? busy.join(' ') : undefined}
        className={cn(
          'flex h-9 flex-col items-center justify-center gap-0 rounded-full border text-sm leading-none outline-none',
          'transition-[background-color,border-color,color,box-shadow,transform] duration-300 ease-out',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          'active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100',
          selected
            ? 'border-primary/30 bg-primary-subtle font-medium text-primary shadow-sm hover:border-primary/50'
            : 'border-dashed border-border bg-transparent text-muted-foreground hover:border-primary/40 hover:bg-primary-subtle/40 hover:text-foreground',
          busy && 'ring-2 ring-warning ring-offset-1 ring-offset-background',
        )}
        onClick={() => toggleHour(hour)}
      >
        {formatHour(hour)}
        {busyLabel ? (
          <span className="text-[10px] font-medium opacity-80">{busyLabel}</span>
        ) : null}
      </button>
    );
  };

  const formatHour = (hour: number) => `${hour.toString().padStart(2, '0')}:00`;

  const selectedIndicator = getDayIndicator(selectedDay);
  const selectedIndex = DAY_OPTIONS.findIndex(({ key }) => key === selectedDay);
  const selectedHours = availability[selectedDay] ?? [];
  const tabRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  const handleTabKeyDown = (event: React.KeyboardEvent, index: number) => {
    const last = DAY_OPTIONS.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    setSelectedDay(DAY_OPTIONS[next].key);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
      <div
        role="tablist"
        aria-label="Day of the week"
        className="relative grid grid-cols-7 border-b border-border/60 bg-muted/40 p-1.5"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-1.5 left-1.5 rounded-lg border border-primary/25 bg-primary-subtle shadow-sm transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{
            width: 'calc((100% - 0.75rem) / 7)',
            transform: `translateX(${selectedIndex * 100}%)`,
          }}
        />
        {DAY_OPTIONS.map(({ key, label }, index) => {
          const indicator = getDayIndicator(key);
          const isSelected = selectedDay === key;
          const total = indicator.morning + indicator.afternoon;

          return (
            <button
              key={key}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={`availability-tab-${key}`}
              aria-selected={isSelected}
              aria-controls="availability-day-panel"
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setSelectedDay(key)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={cn(
                'relative z-10 flex flex-col items-center gap-1 rounded-lg px-1 py-2 outline-none transition-colors duration-300 ease-out',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background',
                isSelected
                  ? 'text-primary'
                  : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
              )}
            >
              <span className="flex items-center text-xs font-semibold sm:text-sm">
                {label}
                {busyDays.has(key) ? (
                  <span
                    aria-label="has busy time"
                    className="ml-0.5 inline-block size-1.5 rounded-full bg-warning"
                  />
                ) : null}
              </span>
              <div className="flex h-4 items-end gap-0.5" aria-hidden="true">
                {[indicator.morning, indicator.afternoon].map((count, bar) => (
                  <div
                    key={bar}
                    className={cn(
                      'w-1.5 rounded-sm transition-[height,background-color] duration-300 ease-out sm:w-2',
                      isSelected
                        ? count > 0
                          ? bar === 0
                            ? 'bg-primary'
                            : 'bg-primary/70'
                          : 'bg-primary/25'
                        : count > 0
                          ? bar === 0
                            ? 'bg-primary/60'
                            : 'bg-primary/40'
                          : 'bg-muted-foreground/20',
                    )}
                    style={{
                      height: count > 0 ? `${Math.min(4 + count * 1.5, 16)}px` : '4px',
                    }}
                  />
                ))}
              </div>
              <span
                className={cn(
                  'text-[10px] font-medium leading-none transition-colors duration-300 sm:text-xs',
                  isSelected ? 'text-primary/80' : 'text-muted-foreground/80',
                )}
              >
                {total > 0 ? `${total}h` : 'Off'}
              </span>
            </button>
          );
        })}
      </div>

      <div
        key={selectedDay}
        role="tabpanel"
        id="availability-day-panel"
        aria-labelledby={`availability-tab-${selectedDay}`}
        className="space-y-6 p-4 animate-in fade-in-0 slide-in-from-bottom-1 duration-500 ease-out fill-mode-both motion-reduce:animate-none"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h4 className="text-base font-semibold text-foreground">
            {DAY_NAMES[selectedDay]}
          </h4>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {describeDay(selectedHours)}
          </p>
        </div>

        <div className="space-y-3">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Sun className="size-4" />
            <span className="text-sm font-medium">Morning</span>
            <span className="text-xs">({selectedIndicator.morning} selected)</span>
          </div>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {MORNING_HOURS.map((hour) => renderHour(hour, 'morning'))}
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Moon className="size-4" />
            <span className="text-sm font-medium">Afternoon/Evening</span>
            <span className="text-xs">({selectedIndicator.afternoon} selected)</span>
          </div>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {AFTERNOON_HOURS.map((hour) => renderHour(hour, 'afternoon'))}
          </div>
        </div>
      </div>
    </div>
  );
}

const DAY_NAMES: Record<DayKey, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

const formatClock = (hour: number) => `${hour.toString().padStart(2, '0')}:00`;

/** "Not available", or the hours chosen as time ranges, e.g. "8 hours · 06:00–12:00, 14:00–16:00". */
export function describeDay(hours: readonly number[]): string {
  if (hours.length === 0) return 'Not available';
  const sorted = [...hours].sort((a, b) => a - b);
  const ranges: Array<[number, number]> = [];
  for (const hour of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && hour === last[1]) last[1] = hour + 1;
    else ranges.push([hour, hour + 1]);
  }
  const count = `${sorted.length} hour${sorted.length === 1 ? '' : 's'}`;
  const spans =
    ranges.length <= 3
      ? ranges
          .map(([from, to]) => `${formatClock(from)}–${formatClock(to % 24)}`)
          .join(', ')
      : `${ranges.length} blocks`;
  return `${count} · ${spans}`;
}
