'use client';

import { useAdminListState } from '@iconicedu/web/components/admin/use-admin-list-state';
import { AdminListPagination } from '@iconicedu/web/components/admin/admin-list-pagination';

import * as React from 'react';
import Link from 'next/link';

import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { useAdminListPage } from '@iconicedu/web/components/admin/use-admin-list-page';
import {
  ADMIN_LIST_REFRESHING_CLASS,
  AdminLoadingBar,
  AdminRowsSkeleton,
} from '@iconicedu/web/components/admin/admin-skeletons';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminFilterBar } from '@iconicedu/web/components/admin/admin-filter-bar';
import { AdminPageHeading } from '@iconicedu/web/components/admin/admin-page-layout';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@iconicedu/ui-web';

import {
  ADMIN_CHANNEL_LIST_PAGE_SIZE,
  type AdminChannelListResponse,
  type AdminChannelListRow,
} from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import type { ListPage } from '@iconicedu/web/components/admin/use-admin-list-page';
import type { UserProfileVM } from '@iconicedu/shared-types';
import {
  CHANNEL_VIEWS,
  channelEditHref,
  type ChannelViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';
import {
  ALL_ADMIN_ACTIONS,
  type ChannelActionPermissions,
} from '@iconicedu/web/lib/admin/admin-permissions';
import { ChannelsTable } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-table';

/** One page of the admin channel list, from `apps/api`. */
async function loadChannelPage(
  endpoint: string,
  query: string,
): Promise<ListPage<AdminChannelListRow>> {
  const api = createApiClient(createSupabaseBrowserClient());
  const page = await api.get<AdminChannelListResponse>(
    endpoint,
    Object.fromEntries(new URLSearchParams(query)),
  );
  return { rows: page.rows, total: page.total, pageCount: page.pageCount };
}

type ChannelsDashboardProps = {
  orgSlug: string;
  /** The org's id, for the `apps/api` admin channels list. */
  orgId: string;
  /** The preset view from the side menu; it fixes the type filter. */
  view?: ChannelViewId;
  /** The channel actions the caller may take; buttons for the rest are hidden. */
  actions?: ChannelActionPermissions;
};

export function ChannelsDashboard({
  orgSlug,
  orgId,
  view = 'all',
  actions = ALL_ADMIN_ACTIONS.channels,
}: ChannelsDashboardProps) {
  const preset = CHANNEL_VIEWS[view];
  // Each view keeps its own saved filters; stable so the saved state restores once.
  const listDefaults = React.useMemo(
    () => ({
      search: '',
      pageIndex: 1,
      typeFilter: preset.kind as string,
      purposeFilter: preset.purpose as string,
      statusFilter: preset.status as string,
      participantFilter: 'all',
    }),
    [preset],
  );
  const {
    state: {
      search,
      pageIndex,
      typeFilter,
      purposeFilter,
      statusFilter,
      participantFilter,
    },
    setFilter,
    hasChanges,
    resetFilters,
    setPageIndex,
    debouncedSearch,
    ready,
  } = useAdminListState(
    view === 'all' ? `channels:${orgSlug}` : `channels:${orgSlug}:${view}`,
    listDefaults,
  );
  const setSearch = (value: string) => setFilter('search', value);
  const setTypeFilter = (value: string) => setFilter('typeFilter', value);
  const setPurposeFilter = (value: string) => setFilter('purposeFilter', value);
  const setStatusFilter = (value: string) => setFilter('statusFilter', value);
  const setParticipantFilter = (value: string) => setFilter('participantFilter', value);
  const [participantFilterOpen, setParticipantFilterOpen] = React.useState(false);

  const [participantOptions, setParticipantOptions] = React.useState<UserProfileVM[]>([]);

  const query = new URLSearchParams({
    page: String(pageIndex),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(typeFilter !== 'all' ? { kind: typeFilter } : {}),
    ...(purposeFilter !== 'all' ? { purpose: purposeFilter } : {}),
    ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
    ...(participantFilter !== 'all' ? { participantId: participantFilter } : {}),
  }).toString();
  const {
    rows,
    total,
    pageCount,
    loading,
    error: fetchError,
    reload,
  } = useAdminListPage<AdminChannelListRow>({
    endpoint: `/admin/channels/${orgId}`,
    query,
    enabled: ready,
    errorMessage: 'Failed to load channels',
    loadPage: loadChannelPage,
  });

  // Everyone in the org, for the participant filter: loaded the first time the
  // filter opens rather than on every visit.
  const participantsRequested = React.useRef(false);
  const loadParticipants = React.useCallback(async () => {
    if (participantsRequested.current) return;
    participantsRequested.current = true;
    try {
      const response = await fetch('/api/admin/channels/participants', {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        participantsRequested.current = false;
        return;
      }
      const payload = (await response.json()) as { data?: UserProfileVM[] };
      setParticipantOptions(payload.data ?? []);
    } catch {
      participantsRequested.current = false;
    }
  }, []);

  // A filter restored from an earlier visit needs its name for the button.
  React.useEffect(() => {
    if (ready && participantFilter !== 'all') void loadParticipants();
  }, [ready, participantFilter, loadParticipants]);

  const participantFilterOptions = React.useMemo(
    () =>
      [...participantOptions]
        .sort((a, b) =>
          (a.profile.displayName ?? '').localeCompare(b.profile.displayName ?? '', 'en', {
            sensitivity: 'base',
          }),
        )
        .map((participant) => ({
          id: participant.ids.id,
          name: participant.profile.displayName ?? 'Unknown',
        })),
    [participantOptions],
  );

  const selectedParticipantFilterLabel =
    participantFilter === 'all'
      ? 'All'
      : (participantFilterOptions.find(
          (participant) => participant.id === participantFilter,
        )?.name ?? 'All');

  return (
    <div className="flex flex-col gap-4">
      <AdminPageHeading
        title={preset.title}
        description={preset.description}
        actions={
          actions.create ? (
            <Button asChild size="sm" className="flex items-center gap-2">
              <Link href={channelEditHref(orgSlug, 'new', view)}>
                <Plus className="size-4" />
                Add new
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div className="rounded-xl border bg-card overflow-hidden">
        <div className="relative">
          {loading && <AdminLoadingBar label="Loading channels" />}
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
              searchPlaceholder="Search channels or participants"
              filterGroups={[
                // A view fixes its own type, purpose or status, so that filter is not offered.
                ...(preset.kind !== 'all'
                  ? []
                  : [
                      {
                        label: 'Type',
                        value: typeFilter,
                        options: [
                          { value: 'all', label: 'All' },
                          { value: 'channel', label: 'Channel' },
                          { value: 'group_dm', label: 'Group message' },
                          { value: 'dm', label: 'Direct message' },
                        ],
                        onChange: setTypeFilter,
                      },
                    ]),
                ...(preset.purpose !== 'all'
                  ? []
                  : [
                      {
                        label: 'Purpose',
                        value: purposeFilter,
                        options: [
                          { value: 'all', label: 'All' },
                          { value: 'learning-space', label: 'Classroom' },
                          { value: 'announcements', label: 'Announcements' },
                          { value: 'support', label: 'Support' },
                          { value: 'chass-requests', label: 'Class requests' },
                          { value: 'general', label: 'General' },
                        ],
                        onChange: setPurposeFilter,
                      },
                    ]),
                ...(preset.status !== 'all'
                  ? []
                  : [
                      {
                        label: 'Status',
                        value: statusFilter,
                        options: [
                          { value: 'all', label: 'All' },
                          { value: 'active', label: 'Active' },
                          { value: 'archived', label: 'Archived' },
                        ],
                        onChange: setStatusFilter,
                      },
                    ]),
              ]}
              extraActiveCount={participantFilter !== 'all' ? 1 : 0}
              onClearExtraFilters={() => setParticipantFilter('all')}
              extraFilters={
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Participant
                  </span>
                  <Popover
                    open={participantFilterOpen}
                    onOpenChange={(open) => {
                      setParticipantFilterOpen(open);
                      if (open) void loadParticipants();
                    }}
                  >
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        role="combobox"
                        aria-expanded={participantFilterOpen}
                        aria-label="Filter by participant"
                        className="w-full justify-between"
                      >
                        <span className="truncate">{selectedParticipantFilterLabel}</span>
                        <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-64 p-0" align="start">
                      <Command>
                        <CommandInput
                          aria-label="Search participants"
                          placeholder="Search participants..."
                        />
                        <CommandList>
                          <CommandEmpty>No participants found.</CommandEmpty>
                          <CommandGroup>
                            <CommandItem
                              value="all"
                              onSelect={() => {
                                setParticipantFilter('all');
                                setParticipantFilterOpen(false);
                              }}
                            >
                              All
                              <Check
                                className={
                                  participantFilter === 'all'
                                    ? 'ml-auto size-4 opacity-100'
                                    : 'ml-auto size-4 opacity-0'
                                }
                              />
                            </CommandItem>
                            {participantFilterOptions.map((participant) => (
                              <CommandItem
                                key={participant.id}
                                value={`${participant.name} ${participant.id}`}
                                onSelect={() => {
                                  setParticipantFilter(participant.id);
                                  setParticipantFilterOpen(false);
                                }}
                              >
                                {participant.name}
                                <Check
                                  className={
                                    participantFilter === participant.id
                                      ? 'ml-auto size-4 opacity-100'
                                      : 'ml-auto size-4 opacity-0'
                                  }
                                />
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                </div>
              }
            />
          </div>
          {fetchError ? (
            <p className="px-6 py-10 text-center text-sm text-destructive">
              {fetchError}
            </p>
          ) : loading && rows.length === 0 ? (
            <AdminRowsSkeleton columns={3} />
          ) : !loading && rows.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              No channels found.
            </p>
          ) : (
            <div className={cn(loading && ADMIN_LIST_REFRESHING_CLASS)}>
              <ChannelsTable
                rows={rows}
                orgSlug={orgSlug}
                view={view}
                actions={actions}
                onChanged={() => void reload()}
              />
            </div>
          )}
        </div>
        <AdminListPagination
          pageIndex={pageIndex}
          pageCount={pageCount}
          total={total}
          pageSize={ADMIN_CHANNEL_LIST_PAGE_SIZE}
          onPageChange={setPageIndex}
        />
      </div>
    </div>
  );
}
