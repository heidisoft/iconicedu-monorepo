'use client';

import { useAdminListState } from '@iconicedu/web/components/admin/use-admin-list-state';
import { AdminListPagination } from '@iconicedu/web/components/admin/admin-list-pagination';

import * as React from 'react';

import { Check, ChevronsUpDown } from 'lucide-react';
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  FieldDescription,
  FieldLegend,
  FieldSet,
  FieldSeparator,
  Input,
  Checkbox,
  Textarea,
  Plus,
  ParticipantSelector,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  ChannelUiDefaultsSettingsSection,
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
  AdminField,
  AdminFieldGroup,
  AdminFormStatus,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';

import {
  ADMIN_CHANNEL_LIST_PAGE_SIZE,
  type AdminChannelListResponse,
  type AdminChannelListRow,
} from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import type { ListPage } from '@iconicedu/web/components/admin/use-admin-list-page';
import type {
  ChannelCapabilityVM,
  ChannelKind,
  ChannelLiveSessionConfigVM,
  ChannelTopicIconKey,
  ChannelPurpose,
  ChannelStatus,
  ChannelVisibility,
  ChannelCreatePayload,
  ChannelPostingPolicyVM,
  ChannelUiDefaultsVM,
  UserProfileVM,
} from '@iconicedu/shared-types';
import { CHANNEL_TOPIC_ICON_GROUPS } from '@iconicedu/shared-types';
import { CHANNEL_TOPIC_ICON_MAP } from '@iconicedu/ui-web/lib/icons';
import {
  CHANNEL_VIEWS,
  type ChannelViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';
import {
  ALL_ADMIN_ACTIONS,
  type ChannelActionPermissions,
} from '@iconicedu/web/lib/admin/admin-permissions';
import { ChannelsTable } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-table';
import { LiveSessionSettingsSection } from '@iconicedu/web/components/admin/live-session-settings-section';
import { withInfoPanelDisabled } from '@iconicedu/web/lib/channels/ui-defaults';
import { DEFAULT_ADMIN_LIVE_SESSION_CONFIG } from '@iconicedu/web/lib/admin/live-session-config';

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
const NO_CHANNEL_ICON_VALUE = '__none__';

type ChannelsDashboardProps = {
  orgSlug: string;
  /** The org's id, for the `apps/api` admin channels list. */
  orgId: string;
  /** The preset view from the side menu; it fixes the type filter. */
  view?: ChannelViewId;
  /** The channel actions the caller may take; buttons for the rest are hidden. */
  actions?: ChannelActionPermissions;
};

type CreateChannelFormState = {
  topic: string;
  iconKey: ChannelTopicIconKey | typeof NO_CHANNEL_ICON_VALUE;
  description: string;
  kind: string;
  purpose: string;
  visibility: string;
  uiDefaults: ChannelUiDefaultsVM;
  status: ChannelStatus;
  liveSession: ChannelLiveSessionConfigVM;
  postingPolicyKind: ChannelPostingPolicyVM['kind'];
  allowThreads: boolean;
  allowReactions: boolean;
  participants: UserProfileVM[];
  capabilities: ChannelCapabilityVM[];
};

function createDefaultChannelUiDefaults(): ChannelUiDefaultsVM {
  return withInfoPanelDisabled({
    themeKey: 'teal',
    defaultRightPanelKey: 'channel_info',
  });
}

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

  // "Create channel" starts with the view's type and purpose.
  const defaultPurpose =
    preset.purpose === 'all' || preset.purpose === 'learning-space'
      ? 'general'
      : preset.purpose;
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [isCreating, setIsCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [participantOptions, setParticipantOptions] = React.useState<UserProfileVM[]>([]);
  const [isSubmitted, setIsSubmitted] = React.useState(false);
  const [formState, setFormState] = React.useState<CreateChannelFormState>({
    topic: '',
    iconKey: NO_CHANNEL_ICON_VALUE,
    description: '',
    kind: preset.kind === 'all' ? 'channel' : preset.kind,
    purpose: defaultPurpose,
    visibility: 'private',
    uiDefaults: createDefaultChannelUiDefaults(),
    status: 'active',
    liveSession: { ...DEFAULT_ADMIN_LIVE_SESSION_CONFIG },
    postingPolicyKind: 'members-only',
    allowThreads: true,
    allowReactions: true,
    participants: [],
    capabilities: [],
  });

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

  // Everyone in the org, for the participant filter and the create dialog:
  // loaded the first time either opens rather than on every visit.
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

  const updateFormState = (patch: Partial<CreateChannelFormState>) => {
    setFormState((prev) => ({ ...prev, ...patch }));
  };

  const resetCreateForm = () => {
    setFormState({
      topic: '',
      iconKey: NO_CHANNEL_ICON_VALUE,
      description: '',
      kind: preset.kind === 'all' ? 'channel' : preset.kind,
      purpose: defaultPurpose,
      visibility: 'private',
      uiDefaults: createDefaultChannelUiDefaults(),
      status: 'active',
      liveSession: { ...DEFAULT_ADMIN_LIVE_SESSION_CONFIG },
      postingPolicyKind: 'members-only',
      allowThreads: true,
      allowReactions: true,
      participants: [],
      capabilities: [],
    });
    setCreateError(null);
    setIsSubmitted(false);
  };

  const handleSubmit = async () => {
    setIsSubmitted(true);
    if (!formState.topic.trim()) {
      setCreateError('Channel name is required.');
      return;
    }
    setIsCreating(true);
    setCreateError(null);
    try {
      const createPayload: ChannelCreatePayload = {
        basics: {
          kind: formState.kind as ChannelKind,
          topic: formState.topic.trim(),
          iconKey: formState.iconKey === NO_CHANNEL_ICON_VALUE ? null : formState.iconKey,
          description: formState.description.trim() || null,
          visibility: formState.visibility as ChannelVisibility,
          purpose: formState.purpose as ChannelPurpose,
        },
        ui: {
          ...formState.uiDefaults,
          themeKey: formState.uiDefaults.themeKey ?? null,
        },
        liveSession: formState.liveSession.enabled ? formState.liveSession : null,
        postingPolicy: {
          kind: formState.postingPolicyKind,
          allowThreads: formState.allowThreads,
          allowReactions: formState.allowReactions,
        },
        lifecycle: { status: formState.status },
        participants: formState.participants.map((participant) => ({
          profileId: participant.ids.id,
          roleInChannel: null,
        })),
        capabilities: formState.capabilities,
      };
      const response = await fetch('/api/admin/channels/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(createPayload),
      });
      const responsePayload = (await response.json()) as {
        success?: boolean;
        message?: string;
      };
      if (!response.ok || !responsePayload.success) {
        setCreateError(responsePayload.message ?? 'Unable to create channel.');
        return;
      }
      setDialogOpen(false);
      resetCreateForm();
      void reload();
    } catch (error) {
      setCreateError(
        error instanceof Error ? error.message : 'Unable to create channel.',
      );
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <AdminPageHeading
        title={preset.title}
        description={preset.description}
        actions={
          actions.create ? (
            <Dialog
              open={dialogOpen}
              onOpenChange={(open) => {
                setDialogOpen(open);
                if (open) void loadParticipants();
                if (!open) resetCreateForm();
              }}
            >
              <DialogTrigger asChild>
                <Button
                  size="sm"
                  className="flex items-center gap-2"
                  onClick={() => {
                    resetCreateForm();
                    setDialogOpen(true);
                  }}
                >
                  <Plus className="size-4" />
                  Add new
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-xl">
                <DialogHeader>
                  <DialogTitle>Create channel</DialogTitle>
                  <DialogDescription>
                    Create a new channel that will appear in the admin list.
                  </DialogDescription>
                </DialogHeader>
                <form
                  id="quick-channel-form"
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleSubmit();
                  }}
                  className="no-scrollbar -mx-4 max-h-[65vh] overflow-y-auto px-4"
                >
                  <div className="grid gap-4 py-2">
                    <FieldSet data-invalid={isSubmitted && !formState.topic.trim()}>
                      <FieldLegend>Basics</FieldLegend>
                      <AdminFieldGroup>
                        <AdminField id="channel-topic" label="Name" required>
                          <Input
                            id="channel-topic"
                            value={formState.topic}
                            onChange={(event) =>
                              updateFormState({ topic: event.target.value })
                            }
                            placeholder="e.g., General updates"
                            required
                            aria-required="true"
                          />
                        </AdminField>
                        <AdminField id="channel-kind" label="Kind">
                          <Select
                            value={formState.kind}
                            onValueChange={(value) => updateFormState({ kind: value })}
                            disabled={false}
                          >
                            <SelectTrigger id="channel-kind">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="channel">Channel</SelectItem>
                              <SelectItem value="group_dm">Group DM</SelectItem>
                              <SelectItem value="dm">DM</SelectItem>
                            </SelectContent>
                          </Select>
                        </AdminField>
                        <AdminField id="channel-purpose" label="Purpose">
                          <Select
                            value={formState.purpose}
                            onValueChange={(value) => updateFormState({ purpose: value })}
                            disabled={false}
                          >
                            <SelectTrigger id="channel-purpose">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="general">General</SelectItem>
                              <SelectItem value="learning-space">Class</SelectItem>
                              <SelectItem value="chass-requests">
                                Class requests
                              </SelectItem>
                              <SelectItem value="support">Support</SelectItem>
                              <SelectItem value="announcements">Announcements</SelectItem>
                            </SelectContent>
                          </Select>
                        </AdminField>
                        <AdminField id="channel-visibility" label="Visibility">
                          <Select
                            value={formState.visibility}
                            onValueChange={(value) =>
                              updateFormState({ visibility: value })
                            }
                          >
                            <SelectTrigger id="channel-visibility">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="private">Private</SelectItem>
                              <SelectItem value="public">Public</SelectItem>
                            </SelectContent>
                          </Select>
                        </AdminField>
                        <AdminField
                          id="channel-icon"
                          label="Icon"
                          description="Optional. Useful for support, public, private, parent, or other group channels."
                        >
                          <Select
                            value={formState.iconKey}
                            onValueChange={(value) =>
                              updateFormState({
                                iconKey: value as
                                  | ChannelTopicIconKey
                                  | typeof NO_CHANNEL_ICON_VALUE,
                              })
                            }
                          >
                            <SelectTrigger id="channel-icon">
                              <SelectValue placeholder="No icon" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NO_CHANNEL_ICON_VALUE}>
                                No icon
                              </SelectItem>
                              {CHANNEL_TOPIC_ICON_GROUPS.map((group) => (
                                <SelectGroup key={group.label}>
                                  <SelectLabel>{group.label}</SelectLabel>
                                  {group.options.map((option) => {
                                    const Icon = CHANNEL_TOPIC_ICON_MAP[option.value];
                                    return (
                                      <SelectItem key={option.value} value={option.value}>
                                        <div className="flex items-center gap-2">
                                          <Icon className="size-4" aria-hidden />
                                          <span>{option.label}</span>
                                        </div>
                                      </SelectItem>
                                    );
                                  })}
                                </SelectGroup>
                              ))}
                            </SelectContent>
                          </Select>
                        </AdminField>
                        <AdminField id="channel-description" label="Description">
                          <Textarea
                            id="channel-description"
                            value={formState.description}
                            onChange={(event) =>
                              updateFormState({ description: event.target.value })
                            }
                            placeholder="Optional description"
                            rows={3}
                          />
                        </AdminField>
                      </AdminFieldGroup>
                    </FieldSet>
                    <FieldSeparator />
                    <FieldSet>
                      <FieldLegend>Posting policy</FieldLegend>
                      <FieldDescription>
                        Control who can post and whether threads or reactions are enabled.
                      </FieldDescription>
                      <AdminFieldGroup>
                        <AdminField id="channel-posting-policy" label="Policy">
                          <Select
                            value={formState.postingPolicyKind}
                            onValueChange={(value) =>
                              updateFormState({
                                postingPolicyKind:
                                  value as ChannelPostingPolicyVM['kind'],
                              })
                            }
                          >
                            <SelectTrigger id="channel-posting-policy">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="everyone">Everyone</SelectItem>
                              <SelectItem value="members-only">Members only</SelectItem>
                              <SelectItem value="staff-only">Staff only</SelectItem>
                              <SelectItem value="read-only">Read only</SelectItem>
                              <SelectItem value="owners_only">Owners only</SelectItem>
                            </SelectContent>
                          </Select>
                        </AdminField>
                        <div className="flex flex-wrap gap-4 pt-2">
                          <AdminToggleField
                            id="quick-channel-allow-threads"
                            label="Allow threads"
                          >
                            <Checkbox
                              id="quick-channel-allow-threads"
                              checked={formState.allowThreads}
                              onCheckedChange={(checked) =>
                                updateFormState({ allowThreads: checked === true })
                              }
                            />
                          </AdminToggleField>
                          <AdminToggleField
                            id="quick-channel-allow-reactions"
                            label="Allow reactions"
                          >
                            <Checkbox
                              id="quick-channel-allow-reactions"
                              checked={formState.allowReactions}
                              onCheckedChange={(checked) =>
                                updateFormState({ allowReactions: checked === true })
                              }
                            />
                          </AdminToggleField>
                        </div>
                      </AdminFieldGroup>
                    </FieldSet>
                    <FieldSeparator />
                    <LiveSessionSettingsSection
                      description="Configure how members can start and join live sessions from the channel header."
                      providerSelectId="channel-live-session-provider"
                      modeSelectId="channel-live-session-mode"
                      joinUrlInputId="channel-live-session-join-url"
                      value={formState.liveSession}
                      onChange={(nextLiveSession) =>
                        updateFormState({ liveSession: nextLiveSession })
                      }
                    />
                    <FieldSet>
                      <FieldLegend>Participants</FieldLegend>
                      <FieldDescription>
                        Select the participants who should be members of this channel.
                      </FieldDescription>
                      <AdminFieldGroup>
                        <ParticipantSelector
                          users={participantOptions}
                          selectedUsers={formState.participants}
                          onUserAdd={(user) =>
                            updateFormState({
                              participants: formState.participants.some(
                                (item) => item.ids.id === user.ids.id,
                              )
                                ? formState.participants
                                : [...formState.participants, user],
                            })
                          }
                          onUserRemove={(user) =>
                            updateFormState({
                              participants: formState.participants.filter(
                                (item) => item.ids.id !== user.ids.id,
                              ),
                            })
                          }
                          placeholder="Add participant"
                        />
                      </AdminFieldGroup>
                    </FieldSet>
                    <FieldSeparator />
                    <FieldSet>
                      <FieldLegend>Capabilities</FieldLegend>
                      <FieldDescription>
                        Enable optional features for this channel.
                      </FieldDescription>
                      <AdminFieldGroup>
                        <div className="flex flex-col gap-2">
                          {(
                            [
                              'has_schedule',
                              'has_homework',
                              'has_summaries',
                            ] as ChannelCapabilityVM[]
                          ).map((capability) => (
                            <AdminToggleField
                              key={capability}
                              id={`quick-channel-capability-${capability}`}
                              label={capability.replace('has_', '').replace('_', ' ')}
                            >
                              <Checkbox
                                id={`quick-channel-capability-${capability}`}
                                checked={formState.capabilities.includes(capability)}
                                onCheckedChange={(checked) =>
                                  updateFormState({
                                    capabilities:
                                      checked === true
                                        ? formState.capabilities.includes(capability)
                                          ? formState.capabilities
                                          : [...formState.capabilities, capability]
                                        : formState.capabilities.filter(
                                            (item) => item !== capability,
                                          ),
                                  })
                                }
                              />
                            </AdminToggleField>
                          ))}
                        </div>
                      </AdminFieldGroup>
                    </FieldSet>
                    <FieldSeparator />
                    <ChannelUiDefaultsSettingsSection
                      themeSelectId="channel-theme-key"
                      uiDefaults={formState.uiDefaults}
                      onUiDefaultsChange={(updates) =>
                        updateFormState({
                          uiDefaults: {
                            ...formState.uiDefaults,
                            ...updates,
                            infoPanel: {
                              ...(formState.uiDefaults.infoPanel ?? {}),
                              ...(updates.infoPanel ?? {}),
                            },
                          },
                        })
                      }
                    />
                    <AdminFormStatus error={createError} />
                  </div>
                </form>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDialogOpen(false)}
                    disabled={isCreating}
                  >
                    Cancel
                  </Button>
                  <AdminSubmitButton
                    form="quick-channel-form"
                    pending={isCreating}
                    pendingLabel="Creating…"
                  >
                    Create channel
                  </AdminSubmitButton>
                </DialogFooter>
              </DialogContent>
            </Dialog>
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
