'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useId, type FormEvent } from 'react';
import { REPORT_PRESETS } from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import {
  PRESET_LABELS,
  reportQueryString,
  type ReportPageQuery,
} from './report-sections';

/** The period every figure on the page covers. It lives in the URL, so it can be shared. */
export function ReportRangeBar({ query }: { query: ReportPageQuery }) {
  const id = useId();
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const href = (next: ReportPageQuery) =>
    `${pathname}?${reportQueryString({ ...next, currency: query.currency })}`;

  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    router.push(href({ from: String(form.get('from')), to: String(form.get('to')) }));
  }

  return (
    <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
      <nav aria-label="Period" className="flex flex-wrap gap-1.5">
        {REPORT_PRESETS.map((preset) => {
          const current = query.range === preset;
          return (
            <Link
              key={preset}
              href={href({ range: preset })}
              scroll={false}
              aria-current={current ? 'true' : undefined}
              className={cn(
                'rounded-full border px-3 py-1.5 text-sm transition-colors',
                current
                  ? 'border-transparent bg-action text-action-foreground'
                  : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {PRESET_LABELS[preset]}
            </Link>
          );
        })}
      </nav>
      <form
        // A new period starts the fields again, so they never show an old choice.
        key={`${query.from}:${query.to}`}
        aria-label="Choose dates"
        onSubmit={applyDates}
        className="flex flex-wrap items-center gap-2"
      >
        <label htmlFor={`${id}-from`} className="sr-only">
          First day
        </label>
        <Input
          id={`${id}-from`}
          name="from"
          type="date"
          required
          defaultValue={query.from}
          className="w-[9.5rem]"
        />
        <span aria-hidden className="text-sm text-muted-foreground">
          to
        </span>
        <label htmlFor={`${id}-to`} className="sr-only">
          Last day
        </label>
        <Input
          id={`${id}-to`}
          name="to"
          type="date"
          required
          defaultValue={query.to}
          className="w-[9.5rem]"
        />
        <Button type="submit" variant="outline">
          Apply
        </Button>
      </form>
    </div>
  );
}
