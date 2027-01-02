'use client';

import { useAdminListState } from '@iconicedu/web/components/admin/use-admin-list-state';
import { AdminListPagination } from '@iconicedu/web/components/admin/admin-list-pagination';

import * as React from 'react';

import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  ADMIN_LIST_REFRESHING_CLASS,
  AdminLoadingBar,
  AdminRowsSkeleton,
} from '@iconicedu/web/components/admin/admin-skeletons';

import { AdminFilterBar } from '@iconicedu/web/components/admin/admin-filter-bar';
import { AdminPageHeading } from '@iconicedu/web/components/admin/admin-page-layout';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@iconicedu/ui-web';
import { DefaultFamilyLeadSetting } from '@iconicedu/web/components/admin/default-family-lead-setting';
import { DedicatedStaffEditor } from '@iconicedu/web/components/admin/dedicated-staff-editor';
import { useAddOn } from '@iconicedu/web/components/admin/admin-area-menu';
import type { AdminFamilyRow } from '@iconicedu/web/lib/admin/families';
import { FamiliesTable } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/families-table';
import { useFamilyActions } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/family-actions';

import {
  FAMILY_VIEWS,
  familyPageHref,
  type FamilyViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/family-views';

const PAGE_SIZE = 10;

type FamiliesDashboardProps = {
  orgSlug: string;
  view?: FamilyViewId;
  /**
   * The organization: shows each family's lead and offers its dedicated staff (ADR-036),
   * and its rename, archive and restore actions (ADR-040 §1).
   */
  staffOrgId?: string;
};

const LIST_DEFAULTS = { search: '', pageIndex: 1, invitesFilter: 'all' };

export function FamiliesDashboard({
  orgSlug,
  view = 'all',
  staffOrgId,
}: FamiliesDashboardProps) {
  const preset = FAMILY_VIEWS[view];
  const [rows, setRows] = React.useState<AdminFamilyRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [pageCount, setPageCount] = React.useState(1);
  const [loading, setLoading] = React.useState(true);
  const [staffFamily, setStaffFamily] = React.useState<AdminFamilyRow | null>(null);
  // Leads and teams are the Dedicated staff & teams add-on (ADR-040 §8).
  const leadsOrgId = useAddOn('dedicated_staff') ? staffOrgId : undefined;
  const [fetchError, setFetchError] = React.useState<string | null>(null);

  const {
    state: { search, pageIndex, invitesFilter },
    setFilter,
    hasChanges,
    resetFilters,
    setPageIndex,
    debouncedSearch,
    ready,
  } = useAdminListState(
    view === 'all' ? `families:${orgSlug}` : `families:${orgSlug}:${view}`,
    LIST_DEFAULTS,
  );
  const setSearch = (value: string) => setFilter('search', value);
  const setInvitesFilter = (value: string) => setFilter('invitesFilter', value);

  const fetchPage = React.useCallback(
    async (page: number) => {
      setLoading(true);
      setFetchError(null);
      try {
        const params = new URLSearchParams({
          orgSlug,
          page: String(page),
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(invitesFilter !== 'all' ? { invites: invitesFilter } : {}),
          ...(leadsOrgId ? { staff: view } : {}),
          ...(view === 'archived' ? { status: 'archived' } : {}),
        });
        const res = await fetch(`/api/admin/families/list?${params.toString()}`);
        const json = (await res.json()) as {
          success?: boolean;
          message?: string;
          rows?: AdminFamilyRow[];
          total?: number;
          pageCount?: number;
        };
        if (!res.ok || !json.success) throw new Error(json.message ?? 'Failed to load');
        setRows(json.rows ?? []);
        setTotal(json.total ?? 0);
        setPageCount(json.pageCount ?? 1);
      } catch (err) {
        setFetchError(err instanceof Error ? err.message : 'Failed to load families');
      } finally {
        setLoading(false);
      }
    },
    [orgSlug, debouncedSearch, invitesFilter, leadsOrgId, view],
  );

  React.useEffect(() => {
    if (ready) void fetchPage(pageIndex);
  }, [ready, fetchPage, pageIndex]);

  const familyActions = useFamilyActions(
    staffOrgId ?? '',
    () => void fetchPage(pageIndex),
  );

  return (
    <div className="flex flex-col gap-4">
      <AdminPageHeading title={preset.title} description={preset.description} />

      {leadsOrgId && view === 'needs-lead' ? (
        <DefaultFamilyLeadSetting orgId={leadsOrgId} />
      ) : null}

      <div className="rounded-xl border bg-card overflow-hidden">
        <div className="relative">
          {loading && <AdminLoadingBar label="Loading families" />}
          <div className="flex flex-col gap-3 border-b bg-muted/30 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="shrink-0 text-sm font-semibold">
              {preset.title} ({total})
            </h2>
            <AdminFilterBar
              embedded
              layout="toolbar"
              pagination={{ pageIndex, pageCount }}
              onClear={resetFilters}
              canClear={hasChanges}
              search={search}
              onSearchChange={setSearch}
              filterGroups={[
                {
                  label: 'Invites',
                  value: invitesFilter,
                  options: [
                    { value: 'all', label: 'All' },
                    { value: 'with-invites', label: 'Pending' },
                    { value: 'without-invites', label: 'None' },
                  ],
                  onChange: setInvitesFilter,
                },
              ]}
            />
          </div>
          {fetchError ? (
            <p className="px-6 py-10 text-center text-sm text-destructive">
              {fetchError}
            </p>
          ) : loading && rows.length === 0 ? (
            <AdminRowsSkeleton columns={leadsOrgId ? 6 : 5} />
          ) : !loading && rows.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              No families found.
            </p>
          ) : (
            <div className={cn(loading && ADMIN_LIST_REFRESHING_CLASS)}>
              <FamiliesTable
                rows={rows}
                familyHref={
                  staffOrgId
                    ? (row) => familyPageHref(orgSlug, row.familyId, view)
                    : undefined
                }
                onOpenStaff={leadsOrgId ? setStaffFamily : undefined}
                {...(staffOrgId
                  ? {
                      onRename: familyActions.onRename,
                      onArchive: familyActions.onArchive,
                      onRestore: familyActions.onRestore,
                      pendingFamilyId: familyActions.pendingFamilyId,
                    }
                  : {})}
              />
            </div>
          )}
        </div>
        <AdminListPagination
          pageIndex={pageIndex}
          pageCount={pageCount}
          total={total}
          pageSize={PAGE_SIZE}
          onPageChange={setPageIndex}
        />
      </div>

      {staffOrgId ? familyActions.dialogs : null}

      {leadsOrgId ? (
        <Dialog
          open={staffFamily !== null}
          onOpenChange={(open) => {
            if (!open) setStaffFamily(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Dedicated staff</DialogTitle>
              <DialogDescription>{staffFamily?.displayName}</DialogDescription>
            </DialogHeader>
            {staffFamily ? (
              <DedicatedStaffEditor
                key={staffFamily.familyId}
                orgId={leadsOrgId}
                target={{ familyId: staffFamily.familyId }}
                teamsHref={`/${orgSlug}/admin/users/teams`}
                onSaved={() => {
                  setStaffFamily(null);
                  void fetchPage(pageIndex);
                }}
              />
            ) : null}
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
