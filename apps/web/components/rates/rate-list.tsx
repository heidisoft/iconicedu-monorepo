'use client';

import type { HTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Info } from 'lucide-react';

/** A short line of context above a rate list, such as the allowed range. */
export function RateNotice({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-border/60 bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A titled group of rates (subjects or classrooms) with its own empty state. */
export function RateSection({
  icon: Icon,
  title,
  description,
  count,
  empty,
  children,
  ...rest
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  count?: number;
  /** Shown instead of the list when there is nothing to list. */
  empty?: { title: string; description: string } | null;
  children?: ReactNode;
} & Pick<HTMLAttributes<HTMLDivElement>, 'aria-label' | 'role'>) {
  return (
    <div className="space-y-3" {...rest}>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Icon className="size-4 text-muted-foreground" aria-hidden />
          <h3 className="text-sm font-semibold">{title}</h3>
          {count !== undefined && count > 0 ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              {count}
            </span>
          ) : null}
        </div>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {empty ? (
        <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-border px-6 py-8 text-center">
          <Icon className="mb-1 size-5 text-muted-foreground/70" aria-hidden />
          <p className="text-sm font-medium">{empty.title}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{empty.description}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/60 bg-card">
          {children}
        </ul>
      )}
    </div>
  );
}
