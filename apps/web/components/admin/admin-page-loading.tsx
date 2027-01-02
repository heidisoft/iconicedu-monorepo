import type { ReactNode } from 'react';
import { DashboardHeader, Skeleton } from '@iconicedu/ui-web';

import type { AdminArea } from './admin-area-menu';
import { AdminLoadingMenu } from './admin-loading-menu';
import {
  AdminEditorSkeleton,
  AdminFieldsCardSkeleton,
  AdminHeadingSkeleton,
  AdminListSkeleton,
  AdminOverviewSkeleton,
  AdminSettingRowsSkeleton,
  AdminSideMenuSkeleton,
  AdminStatsSkeleton,
  AdminTableSkeleton,
  AdminTilesSkeleton,
  LoadingRegion,
} from './admin-skeletons';

export type AdminLoadingVariant =
  | 'list'
  | 'editor'
  | 'profile-editor'
  | 'form'
  | 'overview'
  /** A data table without avatars. */
  | 'table'
  /** A card of filters over a data table. */
  | 'filters'
  /** A section tab bar over a data table. */
  | 'tabs'
  /** Amounts in tiles. */
  | 'stats'
  /** Linked summary cards. */
  | 'tiles'
  /** Rules with a switch each. */
  | 'settings'
  /** One record: its facts, then a table. */
  | 'detail';

/**
 * The `loading.tsx` screen for an admin page: the same frame as `AdminPageShell`
 * (header, the area's real side menu) with a skeleton shaped like the page.
 */
export function AdminPageLoading({
  title,
  area,
  variant = 'list',
  columns,
  label,
  children,
}: {
  title?: string;
  /** The area whose side menu to keep; omit for the generic skeleton menu. */
  area?: AdminArea;
  variant?: AdminLoadingVariant;
  /** How many columns the page's table has. */
  columns?: number;
  /** What screen readers hear, e.g. "Loading classrooms…". */
  label?: string;
  /** The page's own skeleton, instead of a variant. */
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <DashboardHeader title={title} />
      <main className="flex w-full min-w-0 max-w-[100rem] flex-1 flex-col gap-6 self-center p-4 sm:p-6 lg:p-8">
        <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:items-start lg:gap-10">
          {area ? <AdminLoadingMenu area={area} /> : <AdminSideMenuSkeleton />}
          <LoadingRegion
            label={label ?? (title ? `Loading ${title.toLowerCase()}…` : undefined)}
            className="gap-6"
          >
            {children}
            {!children && variant === 'list' && (
              <>
                <AdminHeadingSkeleton actions />
                <AdminListSkeleton />
              </>
            )}
            {variant === 'editor' && (
              <>
                <AdminHeadingSkeleton back />
                <AdminEditorSkeleton />
              </>
            )}
            {variant === 'profile-editor' && (
              <>
                <Skeleton className="h-4 w-24 rounded-md" />
                <AdminEditorSkeleton header />
              </>
            )}
            {variant === 'form' && (
              <>
                <AdminHeadingSkeleton />
                <AdminFieldsCardSkeleton fields={4} />
                <AdminFieldsCardSkeleton fields={2} />
              </>
            )}
            {variant === 'overview' && (
              <>
                <AdminHeadingSkeleton actions />
                <AdminOverviewSkeleton />
              </>
            )}
            {variant === 'table' && (
              <>
                <AdminHeadingSkeleton />
                <AdminTableSkeleton columns={columns} />
              </>
            )}
            {variant === 'filters' && (
              <>
                <AdminHeadingSkeleton />
                <AdminFieldsCardSkeleton fields={2} />
                <AdminTableSkeleton columns={columns} toolbar={false} />
              </>
            )}
            {variant === 'tabs' && (
              <>
                <AdminHeadingSkeleton />
                <div className="flex gap-4 border-b border-border/60 pb-3">
                  <Skeleton className="h-5 w-24 rounded-md" />
                  <Skeleton className="h-5 w-20 rounded-md" />
                </div>
                <AdminTableSkeleton columns={columns} />
              </>
            )}
            {variant === 'stats' && (
              <>
                <AdminHeadingSkeleton />
                <AdminStatsSkeleton />
              </>
            )}
            {variant === 'tiles' && (
              <>
                <AdminHeadingSkeleton />
                <AdminTilesSkeleton />
              </>
            )}
            {variant === 'settings' && (
              <>
                <AdminHeadingSkeleton />
                <AdminSettingRowsSkeleton />
                <AdminSettingRowsSkeleton rows={2} />
              </>
            )}
            {variant === 'detail' && (
              <>
                <AdminHeadingSkeleton back />
                <div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl border bg-card p-5 sm:grid-cols-3 lg:grid-cols-4">
                  {Array.from({ length: 8 }).map((_, index) => (
                    <div key={index} className="flex flex-col gap-2">
                      <Skeleton className="h-3 w-16 rounded-md" />
                      <Skeleton className="h-4 w-28 max-w-full rounded-md" />
                    </div>
                  ))}
                </div>
                <AdminTableSkeleton columns={columns} rows={4} toolbar={false} />
              </>
            )}
          </LoadingRegion>
        </div>
      </main>
    </div>
  );
}
