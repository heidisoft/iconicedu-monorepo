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
import {
  CHANNEL_TOPIC_ICON_GROUPS,
  CONVERSATION_PRESETS,
  POSTING_POLICY_DETAILS,
  conversationTypeOf,
  type AdminChannelMember,
  type ConversationType,
} from '@iconicedu/shared-types';
import { CHANNEL_TOPIC_ICON_MAP } from '@iconicedu/ui-web/lib/icons';
import { LiveSessionSettingsSection } from '@iconicedu/web/components/admin/live-session-settings-section';
import type { ChannelDetail } from '@iconicedu/web/lib/admin/channel-detail';
import { withInfoPanelDisabled } from '@iconicedu/web/lib/channels/ui-defaults';
import { describeConversation } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-summary';
import { DEFAULT_ADMIN_LIVE_SESSION_CONFIG } from '@iconicedu/web/lib/admin/live-session-config';

const NO_CHANNEL_ICON_VALUE = '__none__';

type ChannelFormState = {
  topic: string;
  iconKey: ChannelTopicIconKey | typeof NO_CHANNEL_ICON_VALUE;
  description: string;
  kind: ChannelKind;
  purpose: ChannelPurpose;
  visibility: ChannelVisibility;
  uiDefaults: ChannelUiDefaultsVM;
  status: ChannelStatus;
  liveSession: ChannelLiveSessionConfigVM;
  postingPolicyKind: ChannelPostingPolicyVM['kind'];
  allowThreads: boolean;
  allowReactions: boolean;
  participants: UserProfileVM[];
  managerIds: string[];
  /** Members whose account isn't active; the form keeps them as they are. */
  unlistedMembers: AdminChannelMember[];
  capabilities: ChannelCapabilityVM[];
};

const CREATABLE_TYPES = (Object.keys(CONVERSATION_PRESETS) as ConversationType[]).filter(
  (type) => CONVERSATION_PRESETS[type].createdInAdmin,
);

const VISIBILITY_LABELS: Record<ChannelVisibility, string> = {
  private: 'Private: by invitation',
  public: 'Public: anyone in the organization can join',
};

/** The choices a type offers, with the saved one kept when it isn't offered any more. */
function withSaved<T extends string>(allowed: readonly T[], saved: T): T[] {
  return allowed.includes(saved) ? [...allowed] : [...allowed, saved];
}

/** What a type starts with: how open it is, who posts, threads and reactions. */
function presetState(type: ConversationType) {
  const { kind, purpose, defaults } = CONVERSATION_PRESETS[type];
  return {
    kind,
    purpose,
    visibility: defaults.visibility,
    postingPolicyKind: defaults.postingPolicy.kind,
    allowThreads: defaults.postingPolicy.allowThreads,
    allowReactions: defaults.postingPolicy.allowReactions,
  };
}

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
    status: detail.status,
    liveSession: detail.liveSession,
    postingPolicyKind: detail.postingPolicy.kind,
    allowThreads: detail.postingPolicy.allowThreads,
    allowReactions: detail.postingPolicy.allowReactions,
    participants: detail.participants,
    managerIds: detail.managerIds,
    unlistedMembers: detail.unlistedMembers,
    capabilities: detail.capabilities,
  };
}

function defaultFormState(createDefaults?: ChannelCreateDefaults): ChannelFormState {
  const wanted = createDefaults
    ? conversationTypeOf(createDefaults.kind, createDefaults.purpose)
    : 'general';
  const type = CREATABLE_TYPES.includes(wanted) ? wanted : 'general';
  return {
    ...presetState(type),
    // Class requests are a kind of support, with their own list.
    ...(type === wanted && createDefaults ? { purpose: createDefaults.purpose } : {}),
    topic: '',
    iconKey: NO_CHANNEL_ICON_VALUE,
    description: '',
    uiDefaults: createDefaultChannelUiDefaults(),
    status: 'active',
    liveSession: { ...DEFAULT_ADMIN_LIVE_SESSION_CONFIG },
    participants: [],
    managerIds: [],
    unlistedMembers: [],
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

  const [formState, setFormState] = React.useState<ChannelFormState>(() =>
    initialData ? detailToFormState(initialData) : defaultFormState(createDefaults),
  );
  const type = conversationTypeOf(formState.kind, formState.purpose);
  const preset = CONVERSATION_PRESETS[type];
  // A direct message belongs to the people in it: only how it looks can be changed here.
  const isDirect = type === 'direct' || type === 'group';
  // Settings saved before types had rules stay on offer until they are replaced.
  const saved = initialData;
  const visibilities = withSaved(
    preset.allowed.visibility,
    saved?.basics.visibility ?? formState.visibility,
  );
  const policies = withSaved(
    preset.allowed.postingPolicies,
    saved?.postingPolicy.kind ?? formState.postingPolicyKind,
  );
  const hasMessagingTab =
    !isDirect &&
    (preset.allowed.switches ||
      policies.length > 1 ||
      saved?.postingPolicy.allowThreads === false ||
      saved?.postingPolicy.allowReactions === false);
  const hasLiveTab =
    type === 'general' ||
    type === 'classroom' ||
    isDirect ||
    Boolean(saved?.liveSession.enabled);
  const tabs = React.useMemo(
    () =>
      CHANNEL_TABS.filter(
        ({ id }) =>
          (id !== 'messaging' || hasMessagingTab) && (id !== 'live' || hasLiveTab),
      ),
    [hasMessagingTab, hasLiveTab],
  );
  const tabIds = React.useMemo(() => tabs.map(({ id }) => id), [tabs]);
  const [tab, changeTab] = useAdminEditorTab(tabIds, 'basics');
  const summary = describeConversation({
    type,
    visibility: formState.visibility,
    postingPolicy: formState.postingPolicyKind,
    allowThreads: formState.allowThreads,
  });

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
          kind: formState.kind,
          topic: formState.topic.trim(),
          iconKey: formState.iconKey === NO_CHANNEL_ICON_VALUE ? null : formState.iconKey,
          description: formState.description.trim() || null,
          visibility: formState.visibility,
          purpose: formState.purpose,
        },
        ui: { ...formState.uiDefaults, themeKey: formState.uiDefaults.themeKey ?? null },
        liveSession:
          hasLiveTab && formState.liveSession.enabled ? formState.liveSession : null,
        postingPolicy: {
          kind: formState.postingPolicyKind,
          allowThreads: formState.allowThreads,
          allowReactions: formState.allowReactions,
        },
        lifecycle: { status: formState.status },
        participants: [
          ...formState.participants.map((p) => ({
            profileId: p.ids.id,
            roleInChannel: formState.managerIds.includes(p.ids.id) ? 'manager' : 'member',
          })),
          ...formState.unlistedMembers,
        ],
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
            tabs.map((t) => ({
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
                    disabled={isDirect}
                  />
                </AdminField>
                <AdminField
                  id="channel-type"
                  label="Type"
                  description={preset.description}
                >
                  <Select
                    value={type}
                    onValueChange={(value) =>
                      updateFormState(presetState(value as ConversationType))
                    }
                    disabled={mode === 'edit'}
                  >
                    <SelectTrigger id="channel-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(mode === 'edit' ? [type] : CREATABLE_TYPES).map((option) => (
                        <SelectItem key={option} value={option}>
                          {CONVERSATION_PRESETS[option].label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </AdminField>
                {visibilities.length > 1 && !isDirect ? (
                  <AdminField id="channel-visibility" label="Visibility">
                    <Select
                      value={formState.visibility}
                      onValueChange={(value) =>
                        updateFormState({ visibility: value as ChannelVisibility })
                      }
                    >
                      <SelectTrigger id="channel-visibility">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {visibilities.map((option) => (
                          <SelectItem key={option} value={option}>
                            {VISIBILITY_LABELS[option]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </AdminField>
                ) : null}
                <dl
                  aria-label="Who can use this conversation"
                  className="grid gap-x-4 gap-y-1 rounded-lg border bg-muted/40 p-4 text-sm sm:grid-cols-[auto_1fr]"
                >
                  <dt className="font-medium">Who can see it</dt>
                  <dd className="text-muted-foreground">{summary.see}</dd>
                  <dt className="font-medium">Who can post</dt>
                  <dd className="text-muted-foreground">{summary.post}</dd>
                </dl>
                <AdminField
                  id="channel-icon"
                  label="Icon"
                  description="Optional. Useful for support, public, private, parent, or other group channels."
                >
                  <Select
                    value={formState.iconKey}
                    disabled={isDirect}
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
                    disabled={isDirect}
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
                {isDirect
                  ? 'Only the people in a direct message decide who is in it.'
                  : type === 'classroom'
                    ? 'These follow the class. Change them from the classroom where you can.'
                    : 'Select the participants who should be members of this channel.'}
              </FieldDescription>
              <AdminFieldGroup>
                {isDirect ? (
                  <ul className="flex flex-col gap-1 text-sm">
                    {formState.participants.map((person) => (
                      <li key={person.ids.id}>{person.profile.displayName}</li>
                    ))}
                  </ul>
                ) : (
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
                        managerIds: formState.managerIds.filter(
                          (id) => id !== user.ids.id,
                        ),
                        participants: formState.participants.filter(
                          (p) => p.ids.id !== user.ids.id,
                        ),
                      })
                    }
                    placeholder="Add participant"
                  />
                )}
                {formState.unlistedMembers.length ? (
                  <FieldDescription>
                    {formState.unlistedMembers.length === 1
                      ? '1 member’s account isn’t active. They stay in the channel.'
                      : `${formState.unlistedMembers.length} members’ accounts aren’t active. They stay in the channel.`}
                  </FieldDescription>
                ) : null}
              </AdminFieldGroup>
            </FieldSet>
          </AdminEditorCard>
          {!isDirect && type !== 'support' && formState.participants.length ? (
            <AdminEditorCard>
              <FieldSet>
                <FieldLegend>Managers</FieldLegend>
                <FieldDescription>
                  Managers can post where only staff and managers can, and pin messages. A
                  class’s tutors are managers when they join.
                </FieldDescription>
                <AdminFieldGroup className="max-h-80 overflow-y-auto">
                  {formState.participants.map((person) => {
                    const id = person.ids.id;
                    return (
                      <AdminToggleField
                        key={id}
                        id={`channel-manager-${id}`}
                        label={person.profile.displayName}
                      >
                        <Checkbox
                          id={`channel-manager-${id}`}
                          checked={formState.managerIds.includes(id)}
                          onCheckedChange={(checked) =>
                            updateFormState({
                              managerIds:
                                checked === true
                                  ? [...formState.managerIds, id]
                                  : formState.managerIds.filter((item) => item !== id),
                            })
                          }
                        />
                      </AdminToggleField>
                    );
                  })}
                </AdminFieldGroup>
              </FieldSet>
            </AdminEditorCard>
          ) : null}
        </TabsContent>
        {hasMessagingTab ? (
          <TabsContent
            value="messaging"
            forceMount
            className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
          >
            <AdminEditorCard>
              <FieldSet>
                <FieldLegend>Posting</FieldLegend>
                <AdminFieldGroup>
                  <AdminField
                    id="channel-posting-policy"
                    label="Who can post"
                    description={
                      POSTING_POLICY_DETAILS[formState.postingPolicyKind].description
                    }
                  >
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
                        {policies.map((option) => (
                          <SelectItem key={option} value={option}>
                            {POSTING_POLICY_DETAILS[option].label}
                          </SelectItem>
                        ))}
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
                    <AdminToggleField
                      id="channel-allow-reactions"
                      label="Allow reactions"
                    >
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
            {type === 'general' || type === 'classroom' ? (
              <AdminEditorCard>
                <FieldSet>
                  <FieldLegend>Schedule</FieldLegend>
                  <AdminToggleField
                    id="channel-capability-schedule"
                    label="Show a class schedule in this channel"
                  >
                    <Checkbox
                      id="channel-capability-schedule"
                      checked={formState.capabilities.includes('has_schedule')}
                      onCheckedChange={(checked) =>
                        updateFormState({
                          capabilities: [
                            ...formState.capabilities.filter(
                              (capability) => capability !== 'has_schedule',
                            ),
                            ...(checked === true ? (['has_schedule'] as const) : []),
                          ],
                        })
                      }
                    />
                  </AdminToggleField>
                </FieldSet>
              </AdminEditorCard>
            ) : null}
          </TabsContent>
        ) : null}
        {hasLiveTab ? (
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
        ) : null}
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
