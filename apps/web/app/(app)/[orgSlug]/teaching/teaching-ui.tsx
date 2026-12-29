'use client';

import type { ComponentProps, ReactNode } from 'react';
import { CircleAlert, CircleCheck, type LucideIcon } from 'lucide-react';
import { Badge } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

/** A titled card: every block on a Teaching page sits in one. */
export function TeachingCard({
  icon: Icon,
  title,
  description,
  actions,
  className,
  children,
  ...rest
}: {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
} & Pick<ComponentProps<'div'>, 'role' | 'aria-label'>) {
  return (
    <div
      className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-soft"
      {...rest}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
            {Icon ? <Icon className="size-4 text-primary" aria-hidden /> : null}
            {title}
          </h2>
          {description ? (
            <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions}
      </div>
      <div className={cn('p-5', className)}>{children}</div>
    </div>
  );
}

/** The page's main work, with what is already set or sent beside it on wide screens. */
export function TeachingColumns({ main, side }: { main: ReactNode; side: ReactNode }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
      <div className="flex min-w-0 flex-col gap-6">{main}</div>
      <div className="flex min-w-0 flex-col gap-6">{side}</div>
    </div>
  );
}

/** Nothing to show yet: an icon and a line or two on what would appear. */
export function TeachingEmpty({
  icon: Icon,
  children,
  className,
}: {
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border px-6 py-10 text-center',
        className,
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="max-w-md text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

/** How the last action went. */
export function TeachingStatus({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error ? (
        <p
          role="alert"
          className="flex items-start gap-2.5 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="flex items-start gap-2.5 rounded-xl bg-success/10 px-4 py-3 text-sm text-success"
        >
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{notice}</span>
        </p>
      ) : null}
    </>
  );
}

const TONES = {
  waiting: 'bg-warning/10 text-warning',
  done: 'bg-success/10 text-success',
  upcoming: 'bg-accent-periwinkle text-accent-periwinkle-foreground',
  closed: 'bg-muted text-muted-foreground',
};

/** Where a proposal, an offer, terms or a lesson's pay stand. */
export function StatusBadge({
  tone,
  children,
}: {
  tone: keyof typeof TONES;
  children: ReactNode;
}) {
  return (
    <Badge variant="secondary" className={TONES[tone]}>
      {children}
    </Badge>
  );
}

/** A time to pick: the whole tile is the checkbox's or radio's label. */
export function ChoiceTile({ children, ...input }: ComponentProps<'input'>) {
  return (
    <label className="flex h-full cursor-pointer items-center gap-3 rounded-xl border border-border/60 px-4 py-3 text-sm transition-colors hover:border-primary/40 has-checked:border-primary/40 has-checked:bg-primary-subtle has-checked:font-medium has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-not-allowed has-disabled:opacity-60">
      <input className="size-4 shrink-0 accent-primary" {...input} />
      <span>{children}</span>
    </label>
  );
}
