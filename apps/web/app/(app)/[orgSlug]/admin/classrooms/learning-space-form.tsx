'use client';

import { ClassroomMeetingFeatureSettings } from '@iconicedu/web/components/admin/classroom-meeting-feature-settings';

import * as React from 'react';
import { useRouter } from 'next/navigation';

import {
  Button,
  FieldDescription,
  FieldError,
  FieldLegend,
  FieldSet,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  ChannelUiDefaultsSettingsSection,
  toast,
  ParticipantSelector,
  RecurrenceScheduler,
  Tabs,
  TabsContent,
} from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormActions,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { Textarea } from '@iconicedu/ui-web/ui/textarea';
import {
  CalendarCog,
  CalendarDays,
  FileText,
  History,
  Palette,
  ReceiptText,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import {
  ADMIN_EDITOR_TAB_CONTENT_CLASS,
  AdminEditorCard,
  AdminEditorTabList,
  useAdminEditorTab,
  type AdminEditorTab,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  DEFAULT_LEARNING_SPACE_ICON_KEY,
  LEARNING_SPACE_ICON_MAP,
  LEARNING_SPACE_ICON_OPTIONS,
  type LearningSpaceIconKey,
} from '@iconicedu/ui-web/lib/icons';
import type { RecurrenceFormData } from '@iconicedu/ui-web/lib/recurrence-types';
import type {
  ChannelLiveSessionConfigVM,
  ChannelUiDefaultsVM,
  ClassroomDefaults,
  LearningSpaceCreatePayload,
  ThemeKey,
  UserProfileVM,
} from '@iconicedu/shared-types';
import { STANDARD_SUBJECT_OPTIONS } from '@iconicedu/shared-types';
import {
  buildSchedulesHashKeyFromFormSchedules,
  mapSchedulesToPayload,
  normalizeSchedules,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/learning-space-form-dialog.utils';
import { LiveSessionSettingsSection } from '@iconicedu/web/components/admin/live-session-settings-section';
import { DEFAULT_ADMIN_LIVE_SESSION_CONFIG } from '@iconicedu/web/lib/admin/live-session-config';
import { newClassroomStartingValues } from '@iconicedu/web/lib/admin/classroom-defaults';
import { mergeSubjectOptions } from '@iconicedu/web/lib/subjects/utils';
import type { LearningSpaceDetail } from '@iconicedu/web/lib/admin/learning-space-detail';

const KIND_OPTIONS = [
  { value: 'one_on_one', label: 'One on one' },
  { value: 'small_group', label: 'Small group' },
  { value: 'large_class', label: 'Large class' },
];

type ClassroomTabId =
  | 'basics'
  | 'participants'
  | 'schedule'
  | 'live'
  | 'appearance'
  | 'staff'
  | 'changes'
  | 'billing'
  | 'history';

const CLASSROOM_TABS: (AdminEditorTab & { id: ClassroomTabId })[] = [
  { id: 'basics', label: 'Basics', icon: FileText },
  { id: 'participants', label: 'Participants', icon: Users },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'live', label: 'Live sessions', icon: Video },
  { id: 'appearance', label: 'Appearance', icon: Palette },
];
const CLASSROOM_TAB_IDS = CLASSROOM_TABS.map(({ id }) => id);
/** These have their own audited forms, so they are not part of the classroom's Save. */
const STAFF_TAB: AdminEditorTab & { id: ClassroomTabId } = {
  id: 'staff',
  label: 'Dedicated staff',
  icon: UserCheck,
};
const CHANGES_TAB: AdminEditorTab & { id: ClassroomTabId } = {
  id: 'changes',
  label: 'Class changes',
  icon: CalendarCog,
};
const BILLING_TAB: AdminEditorTab & { id: ClassroomTabId } = {
  id: 'billing',
  label: 'Billing',
  icon: ReceiptText,
};
const HISTORY_TAB: AdminEditorTab & { id: ClassroomTabId } = {
  id: 'history',
  label: 'History',
  icon: History,
};

const mapParticipantsToPayload = (selected: UserProfileVM[]) =>
  selected.map((participant) => ({
    profileId: participant.ids.id,
    kind: participant.kind,
    displayName: participant.profile.displayName,
    avatarUrl: participant.profile.avatar.url ?? null,
    themeKey: participant.ui?.themeKey ?? null,
  }));

function createDefaultUiDefaults(themeKey: ThemeKey = 'teal'): ChannelUiDefaultsVM {
  return {
    themeKey,
    defaultRightPanelOpen: false,
    defaultRightPanelKey: 'channel_info',
    infoPanel: {
      showHeader: false,
      showDetails: false,
      showMedia: false,
      showMembers: false,
      showQuickActions: false,
      showHiddenQuickActions: false,
    },
  };
}

type FormState = {
  kind: string;
  title: string;
  subject: string;
  description: string;
  iconKey: LearningSpaceIconKey;
  uiDefaults: ChannelUiDefaultsVM;
  participants: UserProfileVM[];
  schedules: RecurrenceFormData[];
  liveSession: ChannelLiveSessionConfigVM;
};

type LearningSpaceFormProps = {
  orgSlug: string;
  participantOptions?: UserProfileVM[];
  subjectOptions?: string[];
  defaultScheduleTimezone?: string | null;
  mode?: 'create' | 'edit';
  initialData?: LearningSpaceDetail | null;
  /** The list to return to on Cancel or after saving; defaults to all classrooms. */
  backHref?: string;
  /**
   * False when the caller may edit the classroom but not change its schedule
   * (`classrooms.schedule`): the schedule is shown but cannot be changed.
   */
  canEditSchedule?: boolean;
  /**
   * Settings → Classrooms: a new classroom starts with its icon, colour and live
   * session, and the editor offers only its providers.
   */
  classroomDefaults?: ClassroomDefaults | null;
  /**
   * Edit only, for billing staff: the classroom's prices and their history.
   * It saves on its own, outside the classroom form.
   */
  billingPanel?: React.ReactNode;
  /** Edit only, for billing staff: lesson and class changes that also move billing. */
  changesPanel?: React.ReactNode;
  /** Edit only: who looks after the classroom. It saves on its own too. */
  staffPanel?: React.ReactNode;
  /** Edit only: what changed in the classroom (ADR-031). */
  historyPanel?: React.ReactNode;
};

export function LearningSpaceForm({
  orgSlug,
  participantOptions = [],
  subjectOptions = [...STANDARD_SUBJECT_OPTIONS],
  defaultScheduleTimezone,
  mode = 'create',
  initialData,
  backHref,
  canEditSchedule = true,
  classroomDefaults,
  billingPanel,
  changesPanel,
  staffPanel,
  historyPanel,
}: LearningSpaceFormProps) {
  const router = useRouter();
  const createdClassroomId = React.useRef<string | undefined>(undefined);
  const backUrl = backHref ?? `/${orgSlug}/admin/classrooms`;
  const ownForms = [
    { tab: STAFF_TAB, panel: staffPanel },
    { tab: CHANGES_TAB, panel: changesPanel },
    { tab: BILLING_TAB, panel: billingPanel },
    { tab: HISTORY_TAB, panel: historyPanel },
  ].filter(({ panel }) => mode === 'edit' && Boolean(panel));
  const [tab, changeTab] = useAdminEditorTab<ClassroomTabId>(
    [...CLASSROOM_TAB_IDS, ...ownForms.map((own) => own.tab.id)],
    'basics',
  );

  const initialState = React.useMemo<FormState>(() => {
    const start = newClassroomStartingValues(classroomDefaults);
    return {
      kind: KIND_OPTIONS[0].value,
      title: '',
      subject: '',
      description: '',
      iconKey: start.iconKey,
      uiDefaults: createDefaultUiDefaults(start.themeKey),
      participants: [],
      schedules: [],
      liveSession: start.liveSession,
    };
  }, [classroomDefaults]);

  const [formState, setFormState] = React.useState<FormState>(() => {
    if (mode === 'edit' && initialData) {
      return {
        kind: initialData.basics.kind,
        title: initialData.basics.title,
        subject: initialData.basics.subject ?? '',
        description: initialData.basics.description ?? '',
        iconKey: (initialData.basics.iconKey ??
          DEFAULT_LEARNING_SPACE_ICON_KEY) as LearningSpaceIconKey,
        uiDefaults: {
          ...createDefaultUiDefaults(),
          ...(initialData.settings?.uiDefaults ?? {}),
          themeKey: (initialData.settings?.themeKey ?? 'teal') as ThemeKey,
        },
        participants: initialData.participants ?? [],
        schedules: normalizeSchedules(initialData.schedules ?? []),
        liveSession: initialData.liveSession ?? { ...DEFAULT_ADMIN_LIVE_SESSION_CONFIG },
      };
    }
    return initialState;
  });

  const [isSubmitted, setIsSubmitted] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);

  const initialScheduleHashKey = React.useMemo(
    () => buildSchedulesHashKeyFromFormSchedules(initialData?.schedules ?? []),
    [initialData?.schedules],
  );
  const currentScheduleHashKey = React.useMemo(
    () => buildSchedulesHashKeyFromFormSchedules(formState.schedules),
    [formState.schedules],
  );

  // Class changes and Dedicated staff save on their own and refresh the page. Take the
  // class's new people and schedule then, or Save would put the old ones back.
  const participantKey = (initialData?.participants ?? [])
    .map((participant) => participant.ids.id)
    .sort()
    .join();
  const loaded = React.useRef({ participantKey, initialScheduleHashKey });
  React.useEffect(() => {
    const before = loaded.current;
    loaded.current = { participantKey, initialScheduleHashKey };
    if (!initialData) return;
    if (before.participantKey !== participantKey)
      setFormState((prev) => ({ ...prev, participants: initialData.participants ?? [] }));
    if (before.initialScheduleHashKey !== initialScheduleHashKey)
      setFormState((prev) => ({
        ...prev,
        schedules: normalizeSchedules(initialData.schedules ?? []),
      }));
  }, [initialData, initialScheduleHashKey, participantKey]);

  const subjectSelectOptions = React.useMemo(
    () =>
      mergeSubjectOptions(subjectOptions, [
        initialData?.basics.subject,
        formState.subject,
      ]),
    [formState.subject, initialData?.basics.subject, subjectOptions],
  );

  const iconInvalid = isSubmitted && !formState.iconKey;
  const titleInvalid = isSubmitted && !formState.title.trim();
  const kindInvalid = isSubmitted && !formState.kind;
  const participantsInvalid = isSubmitted && formState.participants.length === 0;
  const invalidTabs = new Set<ClassroomTabId>([
    ...(iconInvalid || titleInvalid || kindInvalid ? (['basics'] as const) : []),
    ...(participantsInvalid ? (['participants'] as const) : []),
  ]);

  const update = (updates: Partial<FormState>) =>
    setFormState((prev) => ({ ...prev, ...updates }));

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitted(true);

    const basicsMissing =
      !formState.iconKey || !formState.title.trim() || !formState.kind;
    const participantsMissing = formState.participants.length === 0;
    if (basicsMissing || participantsMissing) {
      // Fields on other tabs stay hidden, so open the first tab that needs attention.
      changeTab(basicsMissing ? 'basics' : 'participants');
      toast.error('Please fill in all required fields.');
      return;
    }

    const payload: LearningSpaceCreatePayload = {
      basics: {
        title: formState.title.trim(),
        kind: formState.kind,
        iconKey: formState.iconKey,
        subject: formState.subject || null,
        description: formState.description.trim() || null,
      },
      settings: {
        themeKey: formState.uiDefaults.themeKey ?? null,
        uiDefaults: formState.uiDefaults,
      },
      participants: mapParticipantsToPayload(formState.participants),
      liveSession: formState.liveSession.enabled ? formState.liveSession : null,
      schedules: mapSchedulesToPayload(formState.schedules),
    };

    setIsSaving(true);
    try {
      const endpoint =
        mode === 'edit' || createdClassroomId.current
          ? '/api/admin/spaces/update'
          : '/api/admin/spaces/create';
      const body =
        mode === 'edit' || createdClassroomId.current
          ? JSON.stringify({
              learningSpaceId: initialData?.ids.id ?? createdClassroomId.current,
              payload,
              initialScheduleHashKey,
              scheduleHashKey: currentScheduleHashKey,
              hasScheduleChanges: initialScheduleHashKey !== currentScheduleHashKey,
            })
          : JSON.stringify(payload);

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      const result = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: { learningSpaceId?: string };
      };
      if (mode === 'create' && result.data?.learningSpaceId)
        createdClassroomId.current = result.data.learningSpaceId;
      if (!response.ok || !result.success) {
        toast.error(
          result.message ??
            (mode === 'edit'
              ? 'Unable to update classroom.'
              : 'Unable to create classroom.'),
        );
        return;
      }
      toast.success(mode === 'edit' ? 'Classroom updated.' : 'Classroom created.');
      router.push(backUrl);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : mode === 'edit'
            ? 'Unable to update classroom.'
            : 'Unable to create classroom.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Tabs value={tab} onValueChange={changeTab} className="min-w-0 gap-6">
      <AdminEditorTabList
        label="Classroom sections"
        groups={[
          [
            ...CLASSROOM_TABS.map((t) => ({ ...t, invalid: invalidTabs.has(t.id) })),
            ...ownForms.map((own) => own.tab),
          ],
        ]}
      />
      <form
        id="learning-space-form"
        noValidate
        onSubmit={handleSubmit}
        hidden={ownForms.some((own) => own.tab.id === tab)}
        className="flex min-w-0 flex-col gap-6"
      >
        <TabsContent value="basics" forceMount className={ADMIN_EDITOR_TAB_CONTENT_CLASS}>
          <AdminEditorCard>
            <FieldSet>
              <FieldLegend>Basics</FieldLegend>
              <AdminFieldGroup className="grid md:grid-cols-[auto_minmax(0,1fr)]">
                <AdminField
                  id="ls-icon"
                  label="Icon"
                  required
                  error={iconInvalid ? 'Please choose an icon.' : undefined}
                  className="items-center gap-2"
                >
                  <Select
                    value={formState.iconKey}
                    onValueChange={(value) =>
                      update({ iconKey: value as LearningSpaceIconKey })
                    }
                  >
                    <SelectTrigger
                      aria-label="Select icon"
                      className="flex size-9 items-center justify-center rounded-full border border-border bg-muted"
                    >
                      <SelectValue placeholder="Select icon" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {LEARNING_SPACE_ICON_OPTIONS.map((option) => {
                          const Icon = LEARNING_SPACE_ICON_MAP[option.value];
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
                    </SelectContent>
                  </Select>
                </AdminField>
                <AdminField
                  id="ls-title"
                  label="Title"
                  required
                  error={titleInvalid ? 'Title is required.' : undefined}
                >
                  <Input
                    id="ls-title"
                    value={formState.title}
                    onChange={(e) => update({ title: e.target.value })}
                    required
                    aria-invalid={titleInvalid}
                  />
                </AdminField>
              </AdminFieldGroup>
              <AdminFieldGroup columns={2}>
                <AdminField id="ls-subject" label="Subject">
                  <Select
                    value={formState.subject}
                    onValueChange={(value) => update({ subject: value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select subject" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectLabel>Subjects</SelectLabel>
                        {subjectSelectOptions.map((option) => (
                          <SelectItem key={option} value={option}>
                            {option}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </AdminField>
                <AdminField
                  id="ls-kind"
                  label="Kind"
                  required
                  error={kindInvalid ? 'Kind is required.' : undefined}
                >
                  <Select
                    value={formState.kind}
                    onValueChange={(value) => update({ kind: value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select kind" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectLabel>Learning kinds</SelectLabel>
                        {KIND_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </AdminField>
              </AdminFieldGroup>
              <AdminField id="ls-description" label="Description">
                <Textarea
                  id="ls-description"
                  value={formState.description}
                  onChange={(e) => update({ description: e.target.value })}
                  rows={3}
                />
              </AdminField>
            </FieldSet>
          </AdminEditorCard>
        </TabsContent>
        <TabsContent
          value="participants"
          forceMount
          className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
        >
          <AdminEditorCard>
            <FieldSet data-invalid={participantsInvalid}>
              <FieldLegend className="after:ml-1 after:text-destructive after:content-['*']">
                Participants
              </FieldLegend>
              <FieldDescription>
                Select families and educators with grouped chips for quick selection.
              </FieldDescription>
              <AdminFieldGroup>
                <ParticipantSelector
                  users={participantOptions}
                  selectedUsers={formState.participants}
                  onUserAdd={(user) =>
                    update({
                      participants: formState.participants.some(
                        (p) => p.ids.id === user.ids.id,
                      )
                        ? formState.participants
                        : [...formState.participants, user],
                    })
                  }
                  onUserRemove={(user) =>
                    update({
                      participants: formState.participants.filter(
                        (p) => p.ids.id !== user.ids.id,
                      ),
                    })
                  }
                  placeholder="Add participant"
                />
              </AdminFieldGroup>
              <FieldError>
                {participantsInvalid ? 'At least one participant is required.' : null}
              </FieldError>
            </FieldSet>
          </AdminEditorCard>
        </TabsContent>
        <TabsContent
          value="schedule"
          forceMount
          className={ADMIN_EDITOR_TAB_CONTENT_CLASS}
        >
          <AdminEditorCard>
            <FieldSet disabled={!canEditSchedule}>
              <FieldLegend>Schedule</FieldLegend>
              {canEditSchedule ? null : (
                <FieldDescription>
                  Your role can&apos;t change schedules. Ask someone with the Change
                  schedules permission.
                </FieldDescription>
              )}
              <RecurrenceScheduler
                className="max-w-none"
                defaultTimezone={defaultScheduleTimezone}
                schedules={formState.schedules}
                onSchedulesChange={(nextSchedules) =>
                  update({ schedules: nextSchedules })
                }
              />
            </FieldSet>
          </AdminEditorCard>
        </TabsContent>
        <TabsContent value="live" forceMount className={ADMIN_EDITOR_TAB_CONTENT_CLASS}>
          <AdminEditorCard>
            <LiveSessionSettingsSection
              description="Configure the primary channel's live session provider and mode for this classroom."
              providerSelectId="ls-live-session-provider"
              modeSelectId="ls-live-session-mode"
              joinUrlInputId="ls-live-session-join-url"
              value={formState.liveSession}
              onChange={(nextLiveSession) => update({ liveSession: nextLiveSession })}
              allowedProviders={classroomDefaults?.liveSessionProviders}
            />
          </AdminEditorCard>
          <AdminEditorCard>
            <ClassroomMeetingFeatureSettings
              classroomId={initialData?.ids.id}
              value={formState.liveSession}
              onChange={(next) => update({ liveSession: next })}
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
              legend="Settings"
              themeSelectId="ls-theme-key"
              description="Sets the accent color used across this classroom message UI."
              uiDefaults={formState.uiDefaults}
              onUiDefaultsChange={(updates) =>
                update({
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

        <AdminFormActions divider>
          <Button
            type="button"
            variant="outline"
            onClick={() => router.push(backUrl)}
            disabled={isSaving}
          >
            Cancel
          </Button>
          <AdminSubmitButton
            pending={isSaving}
            pendingLabel={mode === 'edit' ? 'Saving…' : 'Creating…'}
          >
            {mode === 'edit' ? 'Save changes' : 'Create classroom'}
          </AdminSubmitButton>
        </AdminFormActions>
      </form>
      {ownForms.map((own) => (
        <TabsContent key={own.tab.id} value={own.tab.id} className="min-w-0">
          {own.panel}
        </TabsContent>
      ))}
    </Tabs>
  );
}
