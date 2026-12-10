import { DashboardHeader, Skeleton } from '@iconicedu/ui-web';

import type { AdminArea } from './admin-area-menu';
import { AdminLoadingMenu } from './admin-loading-menu';
import {
  AdminEditorSkeleton,
  AdminFieldsCardSkeleton,
  AdminHeadingSkeleton,
  AdminListSkeleton,
  AdminOverviewSkeleton,
  AdminSideMenuSkeleton,
  LoadingRegion,
} from './admin-skeletons';

export type AdminLoadingVariant =
  | 'list'
  | 'editor'
  | 'profile-editor'
  | 'form'
  | 'overview';

/**
 * The `loading.tsx` screen for an admin page: the same frame as `AdminPageShell`
 * (header, the area's real side menu) with a skeleton shaped like the page.
 */
export function AdminPageLoading({
  title,
  area,
  variant = 'list',
  label,
}: {
  title?: string;
  /** The area whose side menu to keep; omit for the generic skeleton menu. */
  area?: AdminArea;
  variant?: AdminLoadingVariant;
  /** What screen readers hear, e.g. "Loading classrooms…". */
  label?: string;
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
            {variant === 'list' && (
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
          </LoadingRegion>
        </div>
      </main>
    </div>
  );
}
