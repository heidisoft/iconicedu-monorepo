'use client';

import { useSearchParams } from 'next/navigation';

import { AdminAreaMenu, type AdminArea } from './admin-area-menu';

/**
 * The area menu on a loading screen. The page that would pass `activeId` hasn't
 * rendered yet, so the list view is read from the URL (`?view=` on a list,
 * `?from=` on an editor); otherwise the path picks the highlighted link.
 */
export function AdminLoadingMenu({ area }: { area: AdminArea }) {
  const searchParams = useSearchParams();
  const activeId = searchParams?.get('view') ?? searchParams?.get('from') ?? undefined;
  return <AdminAreaMenu area={area} activeId={activeId} />;
}
