'use client';

import * as React from 'react';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminLoadingBar } from '@iconicedu/web/components/admin/admin-skeletons';

/**
 * The frame every admin list uses, as on the users page: a card with an optional
 * grey toolbar (search, filters, buttons) above the table, and a loading bar.
 */
export function AdminTableCard({
  toolbar,
  loading,
  loadingLabel = 'Loading',
  footer,
  children,
  className,
}: {
  toolbar?: React.ReactNode;
  loading?: boolean;
  loadingLabel?: string;
  /** Below the table, e.g. `AdminListPagination`. */
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('overflow-hidden rounded-xl border bg-card', className)}>
      <div className="relative">
        {loading && <AdminLoadingBar label={loadingLabel} />}
        {toolbar && (
          <div className="flex flex-col gap-3 border-b bg-muted/30 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
            {toolbar}
          </div>
        )}
      </div>
      {children}
      {footer}
    </div>
  );
}

/** What a list or section shows when it has nothing yet: a dashed card. */
export function AdminEmptyState({
  title,
  description,
  action,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-dashed bg-card px-6 py-10 text-center',
        className,
      )}
    >
      <p className="font-medium">{title}</p>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
