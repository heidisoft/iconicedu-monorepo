'use client';

import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Button,
  Calendar,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@iconicedu/ui-web';
import { addWeeks, weekDateLabel } from '@iconicedu/web/lib/booking/booking.api';

const toCalendarDate = (day: string) => {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(year, month - 1, date);
};
const fromCalendarDate = (date: Date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');

/** The 7 days a search covers: step through them, or jump to a date. */
export function SlotWeekNav({
  weekStart,
  today,
  onChange,
}: {
  weekStart: string;
  /** Today where the family is; nothing before it can be booked. */
  today: string;
  onChange: (weekStart: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const move = (weeks: number) => {
    const next = addWeeks(weekStart, weeks);
    onChange(next < today ? today : next);
  };
  const range = `${weekDateLabel(weekStart, 0)} – ${weekDateLabel(weekStart, 6)}`;
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Days shown">
      <Button
        type="button"
        size="icon"
        variant="outline"
        aria-label="Previous 7 days"
        disabled={weekStart <= today}
        onClick={() => move(-1)}
      >
        <ChevronLeft className="size-4" />
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            aria-label={`${range}. Choose another start date`}
            className="min-w-44 tabular-nums"
          >
            <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" />
            <span aria-live="polite">
              {weekStart === today ? 'Next 7 days · ' : ''}
              {range}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0">
          <Calendar
            mode="single"
            autoFocus
            selected={toCalendarDate(weekStart)}
            defaultMonth={toCalendarDate(weekStart)}
            disabled={{ before: toCalendarDate(today) }}
            onSelect={(date) => {
              setOpen(false);
              if (date) onChange(fromCalendarDate(date));
            }}
          />
        </PopoverContent>
      </Popover>
      <Button
        type="button"
        size="icon"
        variant="outline"
        aria-label="Next 7 days"
        onClick={() => move(1)}
      >
        <ChevronRight className="size-4" />
      </Button>
    </div>
  );
}
