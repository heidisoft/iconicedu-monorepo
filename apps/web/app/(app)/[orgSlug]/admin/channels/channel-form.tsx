'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';

import {
  Button,
  FieldDescription,
  FieldLegend,
  FieldSet,
  Input,
  Checkbox,
  Textarea,
  ParticipantSelector,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  ChannelUiDefaultsSettingsSection,
  Tabs,
  TabsContent,
  toast,
} from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormActions,
  AdminFormStatus,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { FileText, MessageSquareText, Palette, Users, Video } from 'lucide-react';
import {
  ADMIN_EDITOR_TAB_CONTENT_CLASS,
  AdminEditorCard,
  AdminEditorTabList,
  useAdminEditorTab,
  type AdminEditorTab,
} from '@iconicedu/web/components/admin/admin-editor-tabs';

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
import { LiveSessionSettingsSection } from '@iconicedu/web/components/admin/live-session-settings-section';
import type { ChannelDetail } from '@iconicedu/web/lib/admin/channel-detail';
import { withInfoPanelDisabled } from '@iconicedu/web/lib/channels/ui-defaults';
import { DEFAULT_ADMIN_LIVE_SESSION_CONFIG } from '@iconicedu/web/lib/admin/live-session-config';

const NO_CHANNEL_ICON_VALUE = '__none__';

type ChannelFormState = {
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

function detailToFormState(detail: ChannelDetail): ChannelFormState {
  return {
    topic: detail.basics.topic ?? '',
    iconKey: detail.basics.iconKey ?? NO_CHANNEL_ICON_VALUE,
    description: detail.basics.description ?? '',
    kind: detail.basics.kind,
    purpose: detail.basics.purpose,
    visibility: detail.basics.visibility,
    uiDefaults: {
      ...createDefaultChannelUiDefaults(),
      ...(detail.ui ?? {}),
      themeKey: detail.ui?.themeKey ?? 'teal',
    },
    status: detail.lifecycle.status,
    liveSession: detail.liveSession ?? { ...DEFAULT_ADMIN_LIVE_SESSION_CONFIG },
    postingPolicyKind: detail.postingPolicy.kind,
    allowThreads: detail.postingPolicy.allowThreads ?? true,
    allowReactions: detail.postingPolicy.allowReactions ?? true,
    participants: detail.participants ?? [],
    capabilities: detail.capabilities ?? [],
  };
}

function defaultFormState(createDefaults?: ChannelCreateDefaults): ChannelFormState {
  return {
    topic: '',
    iconKey: NO_CHANNEL_ICON_VALUE,
    description: '',
    kind: createDefaults?.kind ?? 'channel',
    purpose: createDefaults?.purpose ?? 'general',
    visibility: 'private',
    uiDefaults: createDefaultChannelUiDefaults(),
    status: 'active',
    liveSession: { ...DEFAULT_ADMIN_LIVE_SESSION_CONFIG },
    postingPolicyKind: 'members-only',
    allowThreads: true,
    allowReactions: true,
    participants: [],
    capabilities: [],
  };
}

type ChannelTabId = 'basics' | 'participants' | 'messaging' | 'live' | 'appearance';

const CHANNEL_TABS: (AdminEditorTab & { id: ChannelTabId })[] = [
  { id: 'basics', label: 'Basics', icon: FileText },
  { id: 'participants', label: 'Participants', icon: Users },
  { id: 'messaging', label: 'Messaging', icon: MessageSquareText },
  { id: 'live', label: 'Live sessions', icon: Video },
  { id: 'appearance', label: 'Appearance', icon: Palette },
];
const CHANNEL_TAB_IDS = CHANNEL_TABS.map(({ id }) => id);

type ChannelCreateDefaults = { kind: ChannelKind; purpose: ChannelPurpose };

type ChannelFormProps = {
  orgSlug: string;
  mode: 'create' | 'edit';
  initialData?: ChannelDetail;
  /** What a new channel starts as; follows the list it was opened from. */
  createDefaults?: ChannelCreateDefaults;
  channelId?: string;
  /** The list to return to on Cancel or after saving; defaults to all channels. */
  backHref?: string;
  /** Everyone who can be added, loaded with the page; fetched here when absent. */
  participantOptions?: UserProfileVM[];
};

export function ChannelForm({
  orgSlug,
  mode,
  initialData,
  createDefaults,
  channelId,
  backHref,
  participantOptions: loadedParticipantOptions,
}: ChannelFormProps) {
  const router = useRouter();
  const backUrl = backHref ?? `/${orgSlug}/admin/channels`;
  const [tab, changeTab] = useAdminEditorTab(CHANNEL_TAB_IDS, 'basics');

  const [formState, setFormState] = React.useState<ChannelFormState>(() =>
    initialData ? detailToFormState(initialData) : defaultFormState(createDefaults),
  );
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [isSubmitted, setIsSubmitted] = React.useState(false);
  const [participantOptions, setParticipantOptions] = React.useState<UserProfileVM[]>(
    loadedParticipantOptions ?? [],
  );

  React.useEffect(() => {
    if (loadedParticipantOptions) return;
    void fetch('/api/admin/channels/participants')
      .then((res) => res.json())
      .then((payload: { data?: UserProfileVM[] }) =>
        setParticipantOptions(payload.data ?? []),
      )
      .catch(() => setParticipantOptions([]));
  }, [loadedParticipantOptions]);

  const basicsInvalid = isSubmitted && !formState.topic.trim();

  const updateFormState = (patch: Partial<ChannelFormState>) => {
    setFormState((prev) => ({ ...prev, ...patch }));
  };

  const handleSubmit = async () => {
    setIsSubmitted(true);
    if (!formState.topic.trim()) {
      changeTab('basics');
      setSubmitError('Channel name is required.');
      return;
    }
    setIsSubmitting(true);
    setSubmitError(null);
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
        ui: { ...formState.uiDefaults, themeKey: formState.uiDefaults.themeKey ?? null },
        liveSession: formState.liveSession.enabled ? formState.liveSession : null,
        postingPolicy: {
          kind: formState.postingPolicyKind,
          allowThreads: formState.allowThreads,
          allowReactions: formState.allowReactions,
        },
        lifecycle: { status: formState.status },
        participants: formState.participants.map((p) => ({
          profileId: p.ids.id,
          roleInChannel: null,
        })),
        capabilities: formState.capabilities,
      };

      const endpoint =
        mode === 'edit' ? '/api/admin/channels/update' : '/api/admin/channels/create';
      const body =
        mode === 'edit'
          ? JSON.stringify({ channelId, payload: createPayload })
          : JSON.stringify(createPayload);

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      const responsePayload = (await response.json()) as {
        success?: boolean;
        message?: string;
      };
      if (!response.ok || !responsePayload.success) {
        setSubmitError(responsePayload.message ?? 'Unable to save channel.');
        return;
      }
      toast.success(mode === 'edit' ? 'Channel updated.' : 'Channel created.');
      router.push(backUrl);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Unable to save channel.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}
      className="flex min-w-0 flex-col gap-6"
    >
      <Tabs value={tab} onValueChange={changeTab} className="gap-6">
        <AdminEditorTabList
          label="Channel sections"
          groups={[
            CHANNEL_TABS.map((t) => ({
              ...t,
              invalid: t.id === 'basics' && basicsInvalid,
            })),
          ]}
        />
        <TabsContent value="basics" forceMount className={ADMIN_EDITOR_TAB_CONTENT_CLASS}>
          <AdminEditorCard>
            <FieldSet data-invalid={isSubmitted && !formState.topic.trim()}>
              <FieldLegend>Basics</FieldLegend>
              <AdminFieldGroup>
                <AdminField id="channel-topic" label="Name" required>
                  <Input
                    id="channel-topic"
                    value={formState.topic}
                    onChange={(e) => updateFormState({ topic: e.target.value })}
                    placeholder="e.g., General updates"
                    required
                    aria-required="true"
                  />
                </AdminField>
                <AdminField id="channel-kind" label="Kind">
                  <Select
                    value={formState.kind}
                    onValueChange={(value) => updateFormState({ kind: value })}
                    disabled={mode === 'edit'}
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
                    disabled={mode === 'edit'}
                  >
                    <SelectTrigger id="channel-purpose">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="general">General</SelectItem>
                      <SelectItem value="learning-space">Class</SelectItem>
                      <SelectItem value="chass-requests">Class requests</SelectItem>
                      <SelectItem value="support">Support</SelectItem>
                      <SelectItem value="announcements">Announcements</SelectItem>
                    </SelectContent>
                  </Select>
                </AdminField>
                <AdminField id="channel-visibility" label="Visibility">
                  <Select
                    value={formState.visibility}
                    onValueChange={(value) => updateFormState({ visibility: value })}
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
                      <SelectItem value={NO_CHANNEL_ICON_VALUE}>No icon</SelectItem>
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
                    onChange={(e) => updateFormState({ description: e.target.value })}
                    placeholder="Optional description"
                    rows={3}
                  />
                </AdminField>
              </AdminFieldGroup>
            </FieldSet>
          </AdminEditorCard>
        </TabsContent>
        <TabsContent
          value="participants"
          forceMount
          className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
        >
          <AdminEditorCard>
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
                        (p) => p.ids.id === user.ids.id,
                      )
                        ? formState.participants
                        : [...formState.participants, user],
                    })
                  }
                  onUserRemove={(user) =>
                    updateFormState({
                      participants: formState.participants.filter(
                        (p) => p.ids.id !== user.ids.id,
                      ),
                    })
                  }
                  placeholder="Add participant"
                />
              </AdminFieldGroup>
            </FieldSet>
          </AdminEditorCard>
        </TabsContent>
        <TabsContent
          value="messaging"
          forceMount
          className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
        >
          <AdminEditorCard>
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
                        postingPolicyKind: value as ChannelPostingPolicyVM['kind'],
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
                  <AdminToggleField id="channel-allow-threads" label="Allow threads">
                    <Checkbox
                      id="channel-allow-threads"
                      checked={formState.allowThreads}
                      onCheckedChange={(checked) =>
                        updateFormState({ allowThreads: checked === true })
                      }
                    />
                  </AdminToggleField>
                  <AdminToggleField id="channel-allow-reactions" label="Allow reactions">
                    <Checkbox
                      id="channel-allow-reactions"
                      checked={formState.allowReactions}
                      onCheckedChange={(checked) =>
                        updateFormState({ allowReactions: checked === true })
                      }
                    />
                  </AdminToggleField>
                </div>
              </AdminFieldGroup>
            </FieldSet>
          </AdminEditorCard>
          <AdminEditorCard>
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
                      id={`channel-capability-${capability}`}
                      label={capability.replace('has_', '').replace('_', ' ')}
                    >
                      <Checkbox
                        id={`channel-capability-${capability}`}
                        checked={formState.capabilities.includes(capability)}
                        onCheckedChange={(checked) =>
                          updateFormState({
                            capabilities:
                              checked === true
                                ? formState.capabilities.includes(capability)
                                  ? formState.capabilities
                                  : [...formState.capabilities, capability]
                                : formState.capabilities.filter((c) => c !== capability),
                          })
                        }
                      />
                    </AdminToggleField>
                  ))}
                </div>
              </AdminFieldGroup>
            </FieldSet>
          </AdminEditorCard>
        </TabsContent>
        <TabsContent value="live" forceMount className={ADMIN_EDITOR_TAB_CONTENT_CLASS}>
          <AdminEditorCard>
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
          </AdminEditorCard>
        </TabsContent>
        <TabsContent
          value="appearance"
          forceMount
          className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
        >
          <AdminEditorCard>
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
          </AdminEditorCard>
        </TabsContent>
      </Tabs>

      <AdminFormStatus error={submitError} />
      <AdminFormActions divider>
        <Button
          type="button"
          variant="outline"
          onClick={() => router.push(backUrl)}
          disabled={isSubmitting}
        >
          Cancel
        </Button>
        <AdminSubmitButton
          pending={isSubmitting}
          pendingLabel={mode === 'edit' ? 'Saving…' : 'Creating…'}
        >
          {mode === 'edit' ? 'Save changes' : 'Create channel'}
        </AdminSubmitButton>
      </AdminFormActions>
    </form>
  );
}
