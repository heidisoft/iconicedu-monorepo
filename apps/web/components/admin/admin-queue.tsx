'use client';

import * as React from 'react';
import { Skeleton } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/**
 * Building blocks for admin work queues (support, reported messages): a card with
 * tabbed views in its grey toolbar and a divided list, beside a detail card. They
 * follow `AdminTableCard` and `AdminSettingsCard`, so queues look like the other
 * admin lists.
 */

export type AdminQueueTab<K extends string> = {
  id: K;
  label: string;
  /** Shown as a small count after the label; omit while it is unknown. */
  count?: number;
};

/** The views of a queue, as underlined tabs in the card's toolbar. */
export function AdminQueueTabs<K extends string>({
  label,
  tabs,
  active,
  onSelect,
  className,
}: {
  label: string;
  tabs: AdminQueueTab<K>[];
  active: K;
  onSelect: (id: K) => void;
  /** e.g. `mb-[-1px]` when the tabs sit on their own strip rather than in a toolbar. */
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn('-mb-4 flex min-w-0 flex-nowrap gap-1 overflow-x-auto', className)}
    >
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(tab.id)}
            className={cn(
              'inline-flex h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
              selected
                ? 'border-primary font-semibold text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {tab.label}
            {tab.count !== undefined ? ' ' : null}
            {tab.count !== undefined ? (
              <span
                className={cn(
                  'min-w-5 rounded-full px-1.5 text-center text-xs font-medium tabular-nums',
                  selected
                    ? 'bg-primary/10 text-primary'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** The list and detail side by side on wide screens, stacked below. */
export function AdminQueueLayout({
  list,
  detail,
}: {
  list: React.ReactNode;
  detail: React.ReactNode;
}) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] xl:items-start">
      <div className="min-w-0">{list}</div>
      <div className="min-w-0 xl:sticky xl:top-6">{detail}</div>
    </div>
  );
}

/** One item in a queue list: a full-width button, marked while it is open. */
export function AdminQueueRow({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'relative flex w-full flex-col gap-1.5 px-6 py-4 text-left transition-colors outline-none hover:bg-muted/30 focus-visible:bg-muted/40',
          selected &&
            'bg-primary/5 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary hover:bg-primary/5',
        )}
      >
        {children}
      </button>
    </li>
  );
}

/** The rows of a queue, divided as in the admin tables. */
export function AdminQueueList({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-border/60">{children}</ul>;
}

/** What the detail side shows before anything is opened. */
export function AdminQueuePlaceholder({ children }: { children: React.ReactNode }) {
  return (
    <div className="hidden rounded-xl border border-dashed bg-card px-6 py-16 text-center text-sm text-muted-foreground xl:block">
      {children}
    </div>
  );
}

/** The opened item: a card with a header, then sections split by rules. */
export function AdminDetailCard({
  label,
  header,
  children,
}: {
  label: string;
  header: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={label} className="overflow-hidden rounded-xl border bg-card">
      <header className="flex flex-col gap-2 border-b bg-muted/30 px-6 py-5">
        {header}
      </header>
      <div className="divide-y divide-border/60">{children}</div>
    </section>
  );
}

/** A titled part of a detail card. */
export function AdminDetailSection({
  title,
  description,
  children,
}: {
  title?: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 px-6 py-5">
      {title ? (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {title}
          </h3>
          {description ? (
            <p className="mt-1 text-xs text-muted-foreground">{description}</p>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** A dated list of what happened, with a dot per entry. */
export function AdminTimeline({
  items,
}: {
  items: { id: string; text: React.ReactNode; when: string }[];
}) {
  if (!items.length) return null;
  return (
    <ol className="relative flex flex-col gap-3 border-l border-border/80 pl-4">
      {items.map((item) => (
        <li key={item.id} className="relative text-sm">
          <span
            aria-hidden
            className="absolute top-1.5 -left-[1.3rem] size-2 rounded-full border-2 border-card bg-muted-foreground/40"
          />
          <span>{item.text}</span>
          <span className="block text-xs text-muted-foreground">{item.when}</span>
        </li>
      ))}
    </ol>
  );
}

/** Stands in for a queue's rows on first load, inside its card. */
export function AdminQueueSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <LoadingRegion label="Loading">
      <div className="divide-y divide-border/60">
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="flex flex-col gap-2 px-6 py-4">
            <div className="flex gap-1.5">
              <Skeleton className="h-5 w-16 rounded-full" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <Skeleton className="h-4 w-3/4 rounded-md" />
            <Skeleton className="h-3 w-1/2 rounded-md" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
