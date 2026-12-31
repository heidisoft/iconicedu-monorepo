import { useMemo } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { fetchSessionAttendanceBilling } from '@/lib/api/attendance';
import {
  getSessionCompletionSummary,
  listAdminSessionCompletions,
  listSessionCompletionHistory,
} from '@/lib/api/session-completions';
import { queryKeys } from '@/lib/api/query-keys';
import { useAccount } from '@/hooks/use-account';
import { useProfile } from '@/hooks/use-profile';
import { useOrgPermissions } from '@/hooks/use-org-permissions';
import {
  adminRowsByTab,
  fromProfileCompletion,
  type CompletedSessionRow,
  type CompletedSessionsTab,
  type MonthRange,
} from '@/lib/sessions/completed-sessions';

const PAGE_SIZE = 20;

export function useCompletedSessionsHistory(
  tab: CompletedSessionsTab,
  month: MonthRange,
): {
  rows: CompletedSessionRow[];
  counts: { completed: number; pending: number } | null;
  isOrgAdminView: boolean;
  /** Staff can see sessions but not act on them: who is billed didn't load. */
  attendanceFailed: boolean;
  isPending: boolean;
  isError: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  refetch: () => Promise<unknown>;
} {
  const { data: account } = useAccount();
  const { data: profile } = useProfile();
  const orgId = typeof account?.org_id === 'string' ? account.org_id : '';
  const profileId = typeof profile?.id === 'string' ? profile.id : '';
  // Everyone's sessions need the attendance permission, as the API checks: from the role,
  // or a team, when the API lists only the team's classrooms (ADR-037). Until permissions
  // load, neither list is fetched.
  const permissions = useOrgPermissions();
  const isOrgAdminView = permissions.canSomewhere('classrooms.attendance');
  const ready = permissions.isReady;

  const historyQuery = useInfiniteQuery({
    queryKey: queryKeys.sessionCompletionHistory(orgId, profileId, tab, month.monthKey),
    queryFn: ({ pageParam }) =>
      listSessionCompletionHistory({
        orgId,
        profileId,
        status: tab,
        completedSince: month.start,
        completedUntil: month.end,
        cursor: pageParam,
        limit: PAGE_SIZE,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(ready && orgId && profileId && !isOrgAdminView),
    staleTime: 60_000,
    retry: 1,
  });

  // The admin endpoint returns every occurrence in the window in one response,
  // so both tabs share one query and are split client-side.
  const adminQuery = useQuery({
    queryKey: queryKeys.adminSessionCompletions(orgId, month.monthKey),
    queryFn: () =>
      listAdminSessionCompletions({
        orgId,
        completedSince: month.start,
        completedUntil: month.end,
      }),
    enabled: Boolean(ready && orgId && isOrgAdminView),
    staleTime: 60_000,
    retry: 1,
  });

  // Who is billed and what staff recorded, for the same three months.
  const attendanceQuery = useQuery({
    queryKey: queryKeys.sessionAttendanceBilling(orgId),
    queryFn: () => fetchSessionAttendanceBilling(orgId),
    enabled: Boolean(ready && orgId && isOrgAdminView),
    staleTime: 60_000,
    retry: 1,
  });

  // Same month-scoped counts the home tile shows, for the tab labels. Staff's are counted
  // from the list, whose second tab also has reported and waiting sessions.
  const summaryQuery = useQuery({
    queryKey: queryKeys.sessionCompletionSummary(orgId, profileId, month.monthKey),
    queryFn: () =>
      getSessionCompletionSummary({
        orgId,
        profileId,
        completedSince: month.start,
        completedUntil: month.end,
      }),
    enabled: Boolean(ready && orgId && profileId && !isOrgAdminView),
    staleTime: 60_000,
    retry: 1,
  });

  const adminRows = useMemo(
    () =>
      adminQuery.data ? adminRowsByTab(adminQuery.data, attendanceQuery.data) : null,
    [adminQuery.data, attendanceQuery.data],
  );
  const adminCounts = useMemo(
    () =>
      adminRows && {
        completed: adminRows.completed.length,
        pending: adminRows.pending.length,
      },
    [adminRows],
  );

  const rows = useMemo(() => {
    if (isOrgAdminView) return adminRows?.[tab] ?? [];
    return (historyQuery.data?.pages ?? []).flatMap((page) =>
      page.items.map(fromProfileCompletion),
    );
  }, [adminRows, historyQuery.data, isOrgAdminView, tab]);

  const listQuery = isOrgAdminView ? adminQuery : historyQuery;

  return {
    rows,
    counts: isOrgAdminView ? adminCounts : (summaryQuery.data ?? null),
    isOrgAdminView,
    attendanceFailed: isOrgAdminView && attendanceQuery.isError && !attendanceQuery.data,
    isPending:
      !ready || listQuery.isPending || (isOrgAdminView && attendanceQuery.isPending),
    isError: listQuery.isError,
    hasNextPage: !isOrgAdminView && Boolean(historyQuery.hasNextPage),
    isFetchingNextPage: historyQuery.isFetchingNextPage,
    fetchNextPage: () => {
      if (
        !isOrgAdminView &&
        historyQuery.hasNextPage &&
        !historyQuery.isFetchingNextPage
      ) {
        void historyQuery.fetchNextPage();
      }
    },
    refetch: () =>
      Promise.all([
        listQuery.refetch(),
        isOrgAdminView ? attendanceQuery.refetch() : summaryQuery.refetch(),
      ]),
  };
}
