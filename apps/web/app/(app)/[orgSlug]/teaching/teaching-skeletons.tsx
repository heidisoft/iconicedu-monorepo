'use client';

import type { ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';
import { teachingSection, type TeachingTab } from './teaching-sections';

/** The weekly editor: seven day tabs over that day's morning and afternoon hours. */
export function AvailabilitySkeleton() {
  return (
    <LoadingRegion label="Loading availability…" className="gap-4">
      <div className="overflow-hidden rounded-2xl border border-border/60 bg-card">
        <div className="grid grid-cols-7 border-b border-border/60 bg-muted/40 p-1.5">
          {Array.from({ length: 7 }).map((_, day) => (
            <div key={day} className="flex flex-col items-center gap-2 px-1 py-2">
              <Skeleton className="h-3 w-7 rounded-md" />
              <Skeleton className="h-5 w-2 rounded-sm" />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-6 p-4">
          <Skeleton className="h-5 w-28 rounded-md" />
          {['morning', 'afternoon'].map((half) => (
            <div key={half} className="flex flex-col gap-3">
              <Skeleton className="h-4 w-32 rounded-md" />
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {Array.from({ length: 12 }).map((_, hour) => (
                  <Skeleton key={hour} className="h-9 rounded-full" />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
      <Skeleton className="h-9 w-36 self-end rounded-full" />
    </LoadingRegion>
  );
}

/** Upcoming away times: dates and a reason, with Edit and Remove. */
export function AwayTimesSkeleton() {
  return (
    <LoadingRegion label="Loading away times…" className="rounded-2xl border">
      {Array.from({ length: 3 }).map((_, index) => (
        <div
          key={index}
          className="flex items-center justify-between gap-2 border-b p-3 last:border-b-0"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-4 w-48 max-w-full rounded-md" />
            <Skeleton className="h-3 w-28 max-w-full rounded-md" />
          </div>
          <Skeleton className="h-8 w-28 shrink-0 rounded-full" />
        </div>
      ))}
    </LoadingRegion>
  );
}

/** One rate per subject: name and source on the left, amount on the right. */
export function RatesSkeleton() {
  return (
    <LoadingRegion label="Loading rates…" className="gap-3">
      <Skeleton className="h-5 w-28 rounded-md" />
      <div className="divide-y overflow-hidden rounded-2xl border bg-card">
        {Array.from({ length: 3 }).map((_, index) => (
          <div
            key={index}
            className="flex items-center justify-between gap-4 px-4 py-4 sm:px-5"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-36 max-w-full rounded-md" />
              <Skeleton className="h-3 w-52 max-w-full rounded-md" />
            </div>
            <Skeleton className="h-8 w-24 shrink-0 rounded-full" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

/** The terms in force, then the form that proposes new ones. */
export function CancellationTermsSkeleton() {
  return (
    <LoadingRegion label="Loading cancellation terms…" className="gap-4">
      <div className="flex flex-col gap-2 rounded-2xl border p-4">
        <Skeleton className="h-4 w-44 rounded-md" />
        <Skeleton className="h-4 w-80 max-w-full rounded-md" />
      </div>
      <div className="flex flex-col gap-4 rounded-2xl border p-4">
        <Skeleton className="h-4 w-56 max-w-full rounded-md" />
        <Skeleton className="h-9 w-24 rounded-md" />
        <div className="flex items-center gap-2">
          <Skeleton className="size-4 rounded-sm" />
          <Skeleton className="h-4 w-64 max-w-full rounded-md" />
        </div>
        <Skeleton className="h-9 w-36 rounded-full" />
      </div>
    </LoadingRegion>
  );
}

/** A form card, for the pages that start with one. */
export function FormSkeleton({ label }: { label: string }) {
  return (
    <LoadingRegion label={label} className="gap-5 rounded-2xl border bg-card p-5">
      <Skeleton className="h-5 w-40 rounded-md" />
      <div className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="flex flex-col gap-2">
            <Skeleton className="h-4 w-24 rounded-md" />
            <Skeleton className="h-9 rounded-full" />
          </div>
        ))}
      </div>
      <Skeleton className="h-9 w-36 rounded-full" />
    </LoadingRegion>
  );
}

const SKELETONS: Record<TeachingTab, () => ReactNode> = {
  availability: () => <AvailabilitySkeleton />,
  away: () => <AwayTimesSkeleton />,
  rates: () => <RatesSkeleton />,
  cancellations: () => <CancellationTermsSkeleton />,
  extra: () => <FormSkeleton label="Loading extra lessons…" />,
  'new-class': () => <FormSkeleton label="Loading class offers…" />,
  invite: () => <FormSkeleton label="Loading your invitation link…" />,
};

/** The placeholder shaped like the page `?tab=` opens. */
export function TeachingLoading() {
  return SKELETONS[teachingSection(useSearchParams()?.get('tab')).id]();
}
