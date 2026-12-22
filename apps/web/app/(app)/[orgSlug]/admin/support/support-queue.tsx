'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, Lock } from 'lucide-react';
import {
  SUPPORT_CATEGORY_DETAILS,
  SUPPORT_PRIORITY_LABELS,
  SUPPORT_QUEUE_VIEW_LABELS,
  SUPPORT_REQUEST_CATEGORIES,
  SUPPORT_REQUEST_PRIORITIES,
  isSupportRequestOverdue,
  shownSupportQueueViews,
  type SupportQueueResponse,
  type SupportQueueView,
  type SupportRequestVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminFilterBar } from '@iconicedu/web/components/admin/admin-filter-bar';
import { AdminListPagination } from '@iconicedu/web/components/admin/admin-list-pagination';
import {
  AdminQueueSkeleton,
  AdminQueueTabs,
} from '@iconicedu/web/components/admin/admin-queue';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { AdminTableCard } from '@iconicedu/web/components/admin/admin-table-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { SupportPriorityBadge, SupportStatusBadge } from './support-badges';
import {
  ageOf,
  filterSupportRequests,
  firstResponseOf,
  supportRequestHref,
  type SupportQueueFilters,
} from './support-queue-format';

export const SUPPORT_PAGE_SIZE = 25;
const ANY = 'all';
const NO_FILTERS: SupportQueueFilters = {
  search: '',
  category: ANY,
  priority: ANY,
  owner: ANY,
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

/** Unassigned, Mine, All open, Waiting and Resolved as a table; a row opens the request. */
export function SupportQueue({
  orgId,
  orgSlug,
  initialView = 'unassigned',
  meProfileId,
}: {
  orgId: string;
  orgSlug: string;
  initialView?: SupportQueueView;
  /** The reader's own profile, for the Me owner filter. */
  meProfileId: string | null;
}) {
  const router = useRouter();
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [view, setView] = React.useState<SupportQueueView>(initialView);
  const [queue, setQueue] = React.useState<SupportQueueResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [filters, setFilters] = React.useState<SupportQueueFilters>(NO_FILTERS);

  React.useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    api
      .get<SupportQueueResponse>('/support/requests', { orgId, view })
      .then((result) => {
        if (current) setQueue(result);
      })
      .catch((failure) => {
        if (current) setError(errorMessage(failure));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [api, orgId, view]);

  const selectView = (next: SupportQueueView) => {
    setView(next);
    setPage(1);
    // Kept in the address, so Back from a request returns to this view.
    const url = new URL(window.location.href);
    url.searchParams.set('view', next);
    window.history.replaceState(window.history.state, '', url);
  };
  const setFilter = (key: keyof SupportQueueFilters) => (value: string) => {
    setFilters((previous) => ({ ...previous, [key]: value }));
    setPage(1);
  };

  const owners = React.useMemo(() => {
    const seen = new Map<string, string>();
    for (const request of queue?.requests ?? []) {
      if (request.assignee && request.assignee.profileId !== meProfileId) {
        seen.set(request.assignee.profileId, request.assignee.displayName);
      }
    }
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
  }, [queue, meProfileId]);

  const rows = React.useMemo(
    () => filterSupportRequests(queue?.requests ?? [], filters, meProfileId),
    [queue, filters, meProfileId],
  );
  const pageCount = Math.max(1, Math.ceil(rows.length / SUPPORT_PAGE_SIZE));
  const shown = rows.slice((page - 1) * SUPPORT_PAGE_SIZE, page * SUPPORT_PAGE_SIZE);
  const filtered =
    filters.search.trim() !== '' ||
    filters.category !== ANY ||
    filters.priority !== ANY ||
    filters.owner !== ANY;
  const openRequest = (request: SupportRequestVM) =>
    router.push(supportRequestHref(orgSlug, request.id, view));

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
      <AdminTableCard
        loading={loading && queue !== null}
        toolbar={
          <>
            <h2 className="shrink-0 text-sm font-semibold">
              Requests{queue ? ` (${rows.length})` : ''}
            </h2>
            <AdminFilterBar
              layout="toolbar"
              embedded
              filterTitle="Filter requests"
              filterDescription="Narrow this view by words, topic, priority or owner."
              search={filters.search}
              onSearchChange={setFilter('search')}
              searchPlaceholder="Search questions and people"
              canClear={filtered}
              onClear={() => {
                setFilters(NO_FILTERS);
                setPage(1);
              }}
              filterGroups={[
                {
                  label: 'Topic',
                  value: filters.category,
                  onChange: setFilter('category'),
                  options: [
                    { value: ANY, label: 'All topics' },
                    ...SUPPORT_REQUEST_CATEGORIES.map((category) => ({
                      value: category,
                      label: SUPPORT_CATEGORY_DETAILS[category].label,
                    })),
                  ],
                },
                {
                  label: 'Priority',
                  value: filters.priority,
                  onChange: setFilter('priority'),
                  options: [
                    { value: ANY, label: 'Any priority' },
                    ...SUPPORT_REQUEST_PRIORITIES.map((priority) => ({
                      value: priority,
                      label: SUPPORT_PRIORITY_LABELS[priority],
                    })),
                  ],
                },
                {
                  label: 'Owner',
                  value: filters.owner,
                  onChange: setFilter('owner'),
                  options: [
                    { value: ANY, label: 'Anyone' },
                    ...(meProfileId ? [{ value: 'me', label: 'Me' }] : []),
                    { value: 'none', label: 'Unassigned' },
                    ...owners.map(([value, label]) => ({ value, label })),
                  ],
                },
              ]}
            />
          </>
        }
        footer={
          <AdminListPagination
            pageIndex={page}
            pageCount={pageCount}
            total={rows.length}
            pageSize={SUPPORT_PAGE_SIZE}
            onPageChange={setPage}
          />
        }
      >
        <div className="border-b px-4 sm:px-6">
          <AdminQueueTabs
            label="Queues"
            className="mb-[-1px]"
            tabs={shownSupportQueueViews(queue, view).map((key) => ({
              id: key,
              label: SUPPORT_QUEUE_VIEW_LABELS[key],
              count: queue?.counts[key],
            }))}
            active={view}
            onSelect={selectView}
          />
        </div>
        {!queue ? (
          error ? null : (
            <AdminQueueSkeleton />
          )
        ) : (
          <Table className={ADMIN_TABLE_CLASS} aria-label="Support requests">
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Request
                </TableHead>
                <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Status</TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden md:table-cell')}>
                  Priority
                </TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden lg:table-cell')}>
                  Owner
                </TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden sm:table-cell')}>
                  Asked
                </TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'hidden xl:table-cell')}>
                  First reply
                </TableHead>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6')}>
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length ? (
                shown.map((request) => {
                  const firstResponse = firstResponseOf(request);
                  return (
                    <TableRow
                      key={request.id}
                      className={cn(ADMIN_TABLE_ROW_CLASS, 'cursor-pointer')}
                      onClick={(event) => {
                        // The title is a link already; the rest of the row opens it too.
                        if ((event.target as HTMLElement).closest('a')) return;
                        openRequest(request);
                      }}
                    >
                      <TableCell className="py-3 pl-6">
                        <div className="min-w-0 max-w-xl">
                          <Link
                            href={supportRequestHref(orgSlug, request.id, view)}
                            className="line-clamp-1 font-medium hover:underline"
                          >
                            {request.snippet ?? 'No words, only files'}
                          </Link>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                            <span>{request.requester.displayName}</span>
                            <span className="inline-flex items-center gap-1">
                              {request.category === 'confidential' ? (
                                <Lock aria-hidden className="size-3" />
                              ) : null}
                              {SUPPORT_CATEGORY_DETAILS[request.category].label}
                            </span>
                          </p>
                        </div>
                      </TableCell>
                      <TableCell className="py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <SupportStatusBadge status={request.status} />
                          {isSupportRequestOverdue(request) ? (
                            <Badge variant="destructive">No reply yet</Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="hidden py-3 md:table-cell">
                        <SupportPriorityBadge priority={request.priority} quiet />
                      </TableCell>
                      <TableCell className="hidden py-3 lg:table-cell">
                        {request.assignee ? (
                          <span className="text-sm">{request.assignee.displayName}</span>
                        ) : (
                          <span className="text-sm font-medium text-warning">
                            Unassigned
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="hidden py-3 text-sm text-muted-foreground sm:table-cell">
                        {ageOf(request.createdAt)} ago
                      </TableCell>
                      <TableCell className="hidden py-3 text-sm text-muted-foreground xl:table-cell">
                        {firstResponse ? `After ${firstResponse}` : 'Not answered'}
                      </TableCell>
                      <TableCell className="py-3 pr-6 text-right">
                        <ChevronRight
                          aria-hidden
                          className="ml-auto size-4 text-muted-foreground"
                        />
                      </TableCell>
                    </TableRow>
                  );
                })
              ) : (
                <TableRow className="hover:bg-transparent">
                  <TableCell
                    colSpan={7}
                    className="py-10 text-center text-sm text-muted-foreground"
                  >
                    {filtered
                      ? 'No requests match these filters.'
                      : 'Nothing here. Requests appear as people ask in support.'}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        )}
      </AdminTableCard>
    </div>
  );
}
