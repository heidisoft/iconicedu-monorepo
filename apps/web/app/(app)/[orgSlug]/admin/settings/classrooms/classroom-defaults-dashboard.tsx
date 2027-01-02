'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  CLASSROOM_LIVE_SESSION_PROVIDERS,
  LIVE_SESSION_PROVIDER_LABELS,
  isOnDemandMeetingProvider,
  type ClassroomDefaults,
  type ClassroomDefaultsVM,
  type LearningSpaceIconKey,
  type LiveSessionProviderVM,
  type ThemeKey,
} from '@iconicedu/shared-types';
import { Button, Checkbox, Label } from '@iconicedu/ui-web';
import {
  LEARNING_SPACE_ICON_MAP,
  LEARNING_SPACE_ICON_OPTIONS,
} from '@iconicedu/ui-web/lib/icons';
import { PROFILE_THEME_OPTIONS } from '@iconicedu/ui-web/components/sidebar/user-settings/constants';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { TriangleAlert } from 'lucide-react';
import {
  AdminFormStatus,
  AdminNativeSelect,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import {
  ADMIN_SETTINGS_CARD_CLASS,
  AdminSettingsCard,
  AdminSettingsRow,
} from '@iconicedu/web/components/admin/admin-settings-card';
import { AdminFieldsCardSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { ADMIN_LIVE_SESSION_PROVIDER_OPTIONS } from '@iconicedu/web/lib/admin/live-session-config-options';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; saved: ClassroomDefaultsVM }
  | { kind: 'error'; message: string };

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/** The editor's label for a provider, so both screens name it the same way. */
function providerLabel(provider: LiveSessionProviderVM) {
  return (
    ADMIN_LIVE_SESSION_PROVIDER_OPTIONS.find((option) => option.value === provider)
      ?.label ?? LIVE_SESSION_PROVIDER_LABELS[provider]
  );
}

/** The providers to offer: the editor's, plus any saved one it no longer lists. */
function providerChoices(saved: LiveSessionProviderVM[]) {
  const offered = new Set<LiveSessionProviderVM>([
    ...ADMIN_LIVE_SESSION_PROVIDER_OPTIONS.map((option) => option.value),
    ...saved,
  ]);
  return CLASSROOM_LIVE_SESSION_PROVIDERS.filter((provider) => offered.has(provider));
}

function sameDefaults(a: ClassroomDefaults, b: ClassroomDefaults) {
  return (
    a.liveSessionsEnabled === b.liveSessionsEnabled &&
    a.liveSessionProviders.join() === b.liveSessionProviders.join() &&
    a.meetingProvider === b.meetingProvider &&
    a.meetingMode === b.meetingMode &&
    a.themeKey === b.themeKey &&
    a.iconKey === b.iconKey
  );
}

function defaultsOf(view: ClassroomDefaultsVM): ClassroomDefaults {
  return {
    liveSessionsEnabled: view.liveSessionsEnabled,
    liveSessionProviders: view.liveSessionProviders,
    meetingProvider: view.meetingProvider,
    meetingMode: view.meetingMode,
    themeKey: view.themeKey,
    iconKey: view.iconKey,
  };
}

/** How a new classroom's chip looks with the chosen colour and icon. */
function ClassroomPreview({
  themeKey,
  iconKey,
}: {
  themeKey: ThemeKey;
  iconKey: LearningSpaceIconKey;
}) {
  const Icon = LEARNING_SPACE_ICON_MAP[iconKey];
  return (
    <div
      className={`${ADMIN_SETTINGS_CARD_CLASS} flex items-center gap-4 p-5 sm:p-6`}
      aria-label="Preview"
    >
      <span
        className={cn(
          `theme-${themeKey}`,
          'theme-bg theme-fg flex size-12 shrink-0 items-center justify-center rounded-2xl',
        )}
      >
        <Icon className="size-6" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="truncate text-lg font-semibold tracking-tight">Algebra with Sam</p>
        <p className="text-muted-foreground text-sm">
          How a new classroom looks. Each classroom can still change it.
        </p>
      </div>
    </div>
  );
}

/**
 * What every new classroom starts with: which meeting providers admins may pick,
 * the one booked classrooms use, and the colour and icon. Existing classrooms keep
 * their own settings.
 */
export function ClassroomDefaultsDashboard({
  orgId,
  orgSlug,
}: {
  orgId: string;
  orgSlug: string;
}) {
  const path = `/classroom-defaults/${encodeURIComponent(orgId)}`;
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });
  const [draft, setDraft] = React.useState<ClassroomDefaults | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [status, setStatus] = React.useState<{ ok: boolean; text: string } | null>(null);

  React.useEffect(() => {
    let active = true;
    createApiClient(createSupabaseBrowserClient())
      .get<ClassroomDefaultsVM>(path, undefined, { cache: 'no-store' })
      .then((saved) => {
        if (!active) return;
        setLoad({ kind: 'ready', saved });
        setDraft(defaultsOf(saved));
      })
      .catch(
        (error) =>
          active &&
          setLoad({
            kind: 'error',
            message: errorText(error, 'Could not load the classroom defaults.'),
          }),
      );
    return () => {
      active = false;
    };
  }, [path]);

  if (load.kind === 'loading' || (load.kind === 'ready' && !draft))
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading classroom defaults…</span>
        <AdminFieldsCardSkeleton fields={6} />
      </div>
    );
  if (load.kind === 'error')
    return (
      <p role="alert" className="text-sm">
        {load.message}
      </p>
    );

  const { saved } = load;
  const value = draft!;
  const readOnly = !saved.canEdit;
  const dirty = !sameDefaults(value, defaultsOf(saved));
  const choices = providerChoices(saved.liveSessionProviders);
  const defaultChoices = value.liveSessionProviders.filter(isOnDemandMeetingProvider);

  function change(next: Partial<ClassroomDefaults>) {
    setDraft((current) => ({ ...current!, ...next }));
    setStatus(null);
  }

  function toggleProvider(provider: LiveSessionProviderVM, on: boolean) {
    const providers = CLASSROOM_LIVE_SESSION_PROVIDERS.filter((item) =>
      item === provider ? on : value.liveSessionProviders.includes(item),
    );
    // A provider admins may no longer pick cannot stay the default.
    const meetingProvider =
      value.meetingProvider && providers.includes(value.meetingProvider)
        ? value.meetingProvider
        : null;
    change({ liveSessionProviders: providers, meetingProvider });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setStatus(null);
    try {
      const next = await createApiClient(
        createSupabaseBrowserClient(),
      ).put<ClassroomDefaultsVM>(path, value);
      setLoad({ kind: 'ready', saved: next });
      setDraft(defaultsOf(next));
      setStatus({ ok: true, text: 'Classroom defaults saved.' });
    } catch (error) {
      setStatus({ ok: false, text: errorText(error, 'Could not save the defaults.') });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      aria-label="Classroom defaults"
      className="flex flex-col gap-6"
      onSubmit={(event) => void submit(event)}
    >
      <fieldset disabled={readOnly || saving} className="flex flex-col gap-6">
        <ClassroomPreview themeKey={value.themeKey} iconKey={value.iconKey} />

        <AdminSettingsCard
          title="Live sessions"
          description="How classrooms meet online. Changes apply to new classrooms; existing ones keep their own settings."
        >
          <AdminSettingsRow
            id="classroom-live-enabled"
            label="Live sessions"
            hint="New classrooms start with a Join button for each lesson."
          >
            <Label className="flex items-center gap-2 text-sm font-normal">
              <Checkbox
                id="classroom-live-enabled"
                checked={value.liveSessionsEnabled}
                disabled={readOnly}
                onCheckedChange={(checked) =>
                  change({ liveSessionsEnabled: checked === true })
                }
              />
              Turn on live sessions in new classrooms
            </Label>
          </AdminSettingsRow>
          <AdminSettingsRow
            label="Providers"
            hint="The only providers admins can pick when they create or edit a classroom."
          >
            <div role="group" aria-label="Providers" className="flex flex-col gap-2">
              {choices.map((provider) => (
                <Label
                  key={provider}
                  className="flex items-center gap-2 text-sm font-normal"
                >
                  <Checkbox
                    checked={value.liveSessionProviders.includes(provider)}
                    disabled={readOnly}
                    onCheckedChange={(checked) =>
                      toggleProvider(provider, checked === true)
                    }
                  />
                  {providerLabel(provider)}
                </Label>
              ))}
            </div>
          </AdminSettingsRow>
          <AdminSettingsRow
            id="classroom-default-provider"
            label="Default provider"
            hint="New classrooms start with it, and classrooms made from a family’s booking meet on it. Only providers that create a room by themselves can be the default."
          >
            <div className="flex flex-col gap-2">
              <AdminNativeSelect
                id="classroom-default-provider"
                value={value.meetingProvider ?? ''}
                onChange={(event) =>
                  change({
                    meetingProvider: isOnDemandMeetingProvider(event.target.value)
                      ? event.target.value
                      : null,
                  })
                }
              >
                <option value="">Not chosen</option>
                {defaultChoices.map((provider) => (
                  <option key={provider} value={provider}>
                    {providerLabel(provider)}
                  </option>
                ))}
              </AdminNativeSelect>
              {!value.meetingProvider ? (
                <p className="text-warning flex items-start gap-1.5 text-xs">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>
                    Families can’t book lessons until you choose one.
                    {defaultChoices.length ? null : ' Allow Daily or Zoom above first.'}
                  </span>
                </p>
              ) : null}
            </div>
          </AdminSettingsRow>
          <AdminSettingsRow id="classroom-meeting-mode" label="Mode">
            <AdminNativeSelect
              id="classroom-meeting-mode"
              value={value.meetingMode}
              onChange={(event) =>
                change({
                  meetingMode: event.target.value === 'audio' ? 'audio' : 'video',
                })
              }
            >
              <option value="video">Video</option>
              <option value="audio">Audio only</option>
            </AdminNativeSelect>
          </AdminSettingsRow>
        </AdminSettingsCard>

        <AdminSettingsCard
          title="Appearance"
          description="The colour and icon new classrooms start with, so admins pick from your academy’s look."
        >
          <AdminSettingsRow label="Colour">
            <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-2">
              {PROFILE_THEME_OPTIONS.map((option) => {
                const selected = value.themeKey === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={option.label}
                    title={option.label}
                    disabled={readOnly}
                    onClick={() => change({ themeKey: option.value as ThemeKey })}
                    className={cn(
                      `theme-${option.value}`,
                      'theme-swatch size-8 rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                      selected && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
                    )}
                  />
                );
              })}
            </div>
          </AdminSettingsRow>
          <AdminSettingsRow label="Icon">
            <div
              role="radiogroup"
              aria-label="Icon"
              className="grid grid-cols-6 gap-2 sm:grid-cols-9"
            >
              {LEARNING_SPACE_ICON_OPTIONS.map((option) => {
                const Icon = LEARNING_SPACE_ICON_MAP[option.value];
                const selected = value.iconKey === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={option.label}
                    title={option.label}
                    disabled={readOnly}
                    onClick={() => change({ iconKey: option.value })}
                    className={cn(
                      'flex size-9 items-center justify-center rounded-xl border border-border bg-muted text-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      selected && 'border-primary bg-primary/10 text-primary',
                    )}
                  >
                    <Icon className="size-4" aria-hidden />
                  </button>
                );
              })}
            </div>
          </AdminSettingsRow>
        </AdminSettingsCard>
      </fieldset>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          {status ? (
            <AdminFormStatus
              error={status.ok ? null : status.text}
              notice={status.ok ? status.text : null}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              {readOnly
                ? 'You can view these defaults. Changing them needs the General settings permission.'
                : dirty
                  ? 'You have unsaved changes.'
                  : 'No unsaved changes.'}
            </p>
          )}
          <p className="text-muted-foreground mt-1 text-xs">
            Lesson length, payment and booking rules live under{' '}
            <Link
              href={`/${orgSlug}/admin/settings/payments/offerings`}
              className="underline underline-offset-2"
            >
              Payments → Class offerings
            </Link>
            .
          </p>
        </div>
        {readOnly ? null : (
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={saving || !dirty}
              onClick={() => {
                setStatus(null);
                setDraft(defaultsOf(saved));
              }}
            >
              Discard
            </Button>
            <AdminSubmitButton pending={saving} disabled={!dirty}>
              Save changes
            </AdminSubmitButton>
          </div>
        )}
      </div>
    </form>
  );
}
