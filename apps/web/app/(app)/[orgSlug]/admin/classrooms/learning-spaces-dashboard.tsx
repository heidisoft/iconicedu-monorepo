'use client';

import { useAdminListState } from '@iconicedu/web/components/admin/use-admin-list-state';

import * as React from 'react';
import Link from 'next/link';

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
import { Check, ChevronsUpDown, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useAdminListPage } from '@iconicedu/web/components/admin/use-admin-list-page';
import {
  ADMIN_LIST_REFRESHING_CLASS,
  AdminLoadingBar,
  AdminRowsSkeleton,
} from '@iconicedu/web/components/admin/admin-skeletons';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminFilterBar } from '@iconicedu/web/components/admin/admin-filter-bar';
import { AdminPageHeading } from '@iconicedu/web/components/admin/admin-page-layout';

import type { AdminLearningSpaceRow } from '@iconicedu/web/lib/admin/learning-spaces';
import { LearningSpacesTable } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/learning-spaces-table';
import type { UserProfileVM } from '@iconicedu/shared-types';
import {
  CLASSROOM_VIEWS,
  classroomEditHref,
  type ClassroomViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classroom-views';

const PAGE_SIZE = 10;

type LearningSpacesDashboardProps = {
  orgSlug: string;
  /** The preset view from the side menu; it fixes the status filter. */
  view?: ClassroomViewId;
};

export function LearningSpacesDashboard({
  orgSlug,
  view = 'all',
}: LearningSpacesDashboardProps) {
  const preset = CLASSROOM_VIEWS[view];
  // Each view keeps its own saved filters; stable so the saved state restores once.
  const listDefaults = React.useMemo(
    () => ({
      search: '',
      pageIndex: 1,
      statusFilter: preset.status as string,
      participantFilter: 'all',
    }),
    [preset],
  );
  const {
    state: { search, pageIndex, statusFilter, participantFilter },
    setFilter,
    setPageIndex,
    debouncedSearch,
    ready,
  } = useAdminListState(
    view === 'all' ? `classrooms:${orgSlug}` : `classrooms:${orgSlug}:${view}`,
    listDefaults,
  );
  const setSearch = (value: string) => setFilter('search', value);
  const setStatusFilter = (value: string) => setFilter('statusFilter', value);
  const setParticipantFilter = (value: string) => setFilter('participantFilter', value);
  const [participantFilterOpen, setParticipantFilterOpen] = React.useState(false);
  const [participantOptions, setParticipantOptions] = React.useState<UserProfileVM[]>([]);

  const query = new URLSearchParams({
    orgSlug,
    page: String(pageIndex),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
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
  } = useAdminListPage<AdminLearningSpaceRow>({
    endpoint: '/api/admin/spaces/list',
    query,
    enabled: ready,
    errorMessage: 'Failed to load classrooms',
  });

  // Everyone in the org, for the participant filter: loaded the first time the
  // filter opens rather than on every visit.
  const participantsRequested = React.useRef(false);
  const loadParticipants = React.useCallback(async () => {
    if (participantsRequested.current) return;
    participantsRequested.current = true;
    try {
      const response = await fetch('/api/admin/spaces/participants', {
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
        .map((p) => ({ id: p.ids.id, name: p.profile.displayName ?? 'Unknown' })),
    [participantOptions],
  );

  const selectedParticipantFilterLabel =
    participantFilter === 'all'
      ? 'All'
      : (participantFilterOptions.find((p) => p.id === participantFilter)?.name ?? 'All');

  return (
    <div className="flex flex-col gap-4">
      <AdminPageHeading
        title={preset.title}
        description={preset.description}
        actions={
          <Button asChild size="sm" className="flex items-center gap-2">
            <Link href={classroomEditHref(orgSlug, 'new', view)}>
              <Plus className="size-4" />
              Add new
            </Link>
          </Button>
        }
      />

      <div className="rounded-xl border bg-card overflow-hidden">
        <div className="relative">
          {loading && <AdminLoadingBar label="Loading classrooms" />}
          <div className="flex flex-col gap-3 border-b bg-muted/30 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="shrink-0 text-sm font-semibold">
              {preset.title} ({total})
            </h2>
            <AdminFilterBar
              embedded
              layout="toolbar"
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search classrooms or participants"
              filterGroups={[
                // A view fixes its own status, so that filter is not offered.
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
                          { value: 'paused', label: 'Paused' },
                        ],
                        onChange: setStatusFilter,
                      },
                    ]),
              ]}
              extraActiveCount={participantFilter === 'all' ? 0 : 1}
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
              No classrooms found.
            </p>
          ) : (
            <div className={cn(loading && ADMIN_LIST_REFRESHING_CLASS)}>
              <LearningSpacesTable
                rows={rows}
                orgSlug={orgSlug}
                view={view}
                onChanged={() => void reload()}
              />
            </div>
          )}
        </div>
        {total > 0 && (
          <div className="flex items-center justify-between px-6 py-3 border-t">
            <p className="text-xs text-muted-foreground">
              {(pageIndex - 1) * PAGE_SIZE + 1}–{Math.min(pageIndex * PAGE_SIZE, total)}{' '}
              of {total}
            </p>
            {pageCount > 1 && (
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 w-8 p-0"
                  disabled={pageIndex <= 1}
                  onClick={() => setPageIndex((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="px-2 text-xs text-muted-foreground">
                  Page {pageIndex} of {pageCount}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 w-8 p-0"
                  disabled={pageIndex >= pageCount}
                  onClick={() => setPageIndex((p) => Math.min(pageCount, p + 1))}
                  aria-label="Next page"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
