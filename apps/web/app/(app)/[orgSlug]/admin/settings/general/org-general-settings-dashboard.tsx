'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import type { OrgProfileInput, OrgProfileVM } from '@iconicedu/shared-types';
import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Label,
  Textarea,
} from '@iconicedu/ui-web';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@iconicedu/ui-web/ui/input-group';
import { Clock, Globe, Link2, Mail, MapPin, Phone } from 'lucide-react';
import {
  AdminFormStatus,
  AdminNativeSelect,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminFieldsCardSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { timezoneOptionsWith } from '@iconicedu/web/components/admin/option-lists';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; profile: OrgProfileVM }
  | { kind: 'error'; message: string };

const CARD_CLASS = 'rounded-2xl border border-border/60 bg-card';

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (
    words
      .slice(0, 2)
      .map((word) => word[0]!.toUpperCase())
      .join('') || '?'
  );
}

/** "3:42 pm" in the organization's timezone, or null when it isn't set. */
function localTime(timezone: string | null) {
  if (!timezone) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone,
    }).format(new Date());
  } catch {
    return null;
  }
}

/** A card of settings rows with a title. */
function SettingsCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className={CARD_CLASS} aria-label={title}>
      <header className="border-b border-border/60 px-5 py-4 sm:px-6">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="text-muted-foreground mt-0.5 text-sm">{description}</p>
      </header>
      <div className="divide-y divide-border/60">{children}</div>
    </section>
  );
}

/** One setting: its label and help on the left, the control on the right. */
function SettingsRow({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-2 px-5 py-4 sm:grid-cols-3 sm:gap-6 sm:px-6">
      <div className="min-w-0">
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        {hint ? <p className="text-muted-foreground mt-1 text-xs">{hint}</p> : null}
      </div>
      <div className="min-w-0 sm:col-span-2">{children}</div>
    </div>
  );
}

function IconInput({
  icon: Icon,
  ...props
}: React.ComponentProps<typeof InputGroupInput> & {
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <InputGroup>
      <InputGroupAddon>
        <Icon className="size-4" />
      </InputGroupAddon>
      <InputGroupInput {...props} />
    </InputGroup>
  );
}

/**
 * The organization's own details: its name, how families and staff reach it, and
 * the timezone it works in. Messaging and AI settings live under Settings → Messaging.
 */
export function OrgGeneralSettingsDashboard({ orgId }: { orgId: string }) {
  const router = useRouter();
  const path = `/orgs/${encodeURIComponent(orgId)}/profile`;
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });
  const [saving, setSaving] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [status, setStatus] = React.useState<{ ok: boolean; text: string } | null>(null);
  // Remounts the uncontrolled form after a save or discard so it shows saved values.
  const [formKey, setFormKey] = React.useState(0);

  React.useEffect(() => {
    let active = true;
    createApiClient(createSupabaseBrowserClient())
      .get<OrgProfileVM>(path, undefined, { cache: 'no-store' })
      .then((profile) => active && setLoad({ kind: 'ready', profile }))
      .catch(
        (error) =>
          active &&
          setLoad({
            kind: 'error',
            message: errorText(error, 'Could not load the organization details.'),
          }),
      );
    return () => {
      active = false;
    };
  }, [path]);

  if (load.kind === 'loading')
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading organization details…</span>
        <AdminFieldsCardSkeleton fields={6} />
      </div>
    );
  if (load.kind === 'error')
    return (
      <p role="alert" className="text-sm">
        {load.message}
      </p>
    );

  const { profile } = load;
  const time = localTime(profile.timezone);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => {
      const text = String(data.get(key) ?? '').trim();
      return text || null;
    };
    const input: OrgProfileInput = {
      name: value('name') ?? '',
      contactEmail: value('contactEmail'),
      contactPhone: value('contactPhone'),
      websiteUrl: value('websiteUrl'),
      address: value('address'),
      timezone: value('timezone'),
    };
    setSaving(true);
    setStatus(null);
    try {
      const saved = await createApiClient(
        createSupabaseBrowserClient(),
      ).put<OrgProfileVM>(path, input);
      setLoad({ kind: 'ready', profile: saved });
      setFormKey((key) => key + 1);
      setDirty(false);
      setStatus({ ok: true, text: 'Organization details saved.' });
      // The name shows in the sidebar and page titles.
      if (saved.name !== profile.name) router.refresh();
    } catch (error) {
      setStatus({ ok: false, text: errorText(error, 'Could not save the details.') });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      key={formKey}
      aria-label="Organization details"
      className="flex flex-col gap-6"
      onChange={() => {
        setDirty(true);
        setStatus(null);
      }}
      onSubmit={(event) => void submit(event)}
    >
      <div className={`${CARD_CLASS} flex items-center gap-4 p-5 sm:p-6`}>
        <Avatar className="size-12 rounded-2xl">
          <AvatarFallback className="rounded-2xl bg-primary/15 text-lg font-semibold text-primary">
            {initials(profile.name)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold tracking-tight">{profile.name}</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <Badge
              variant="secondary"
              className="gap-1 font-normal"
              title="Part of every link to this organization, so it can’t be changed here."
            >
              <Link2 className="size-3" aria-hidden />
              Web address: /{profile.slug}
            </Badge>
            <Badge variant="secondary" className="gap-1 font-normal">
              <Clock className="size-3" aria-hidden />
              {profile.timezone
                ? `${profile.timezone}${time ? ` · ${time}` : ''}`
                : 'No timezone set'}
            </Badge>
          </div>
        </div>
      </div>

      <SettingsCard
        title="Organization"
        description="How your organization appears across the app."
      >
        <SettingsRow
          id="org-name"
          label="Name"
          hint="Shown in the sidebar, emails and invitations."
        >
          <InputGroup>
            <InputGroupInput
              id="org-name"
              name="name"
              required
              maxLength={120}
              defaultValue={profile.name}
            />
          </InputGroup>
        </SettingsRow>
        <SettingsRow
          id="org-timezone"
          label="Timezone"
          hint="The timezone you work in. Billing keeps its own timezone."
        >
          <AdminNativeSelect
            id="org-timezone"
            name="timezone"
            defaultValue={profile.timezone ?? ''}
          >
            <option value="">Not set</option>
            {timezoneOptionsWith(profile.timezone).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </AdminNativeSelect>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard
        title="Contact"
        description="How families and staff reach you. Leave a field empty to keep it private."
      >
        <SettingsRow id="org-email" label="Contact email">
          <IconInput
            icon={Mail}
            id="org-email"
            name="contactEmail"
            type="email"
            maxLength={254}
            placeholder="hello@example.com"
            defaultValue={profile.contactEmail ?? ''}
          />
        </SettingsRow>
        <SettingsRow id="org-phone" label="Phone">
          <IconInput
            icon={Phone}
            id="org-phone"
            name="contactPhone"
            type="tel"
            maxLength={40}
            placeholder="+1 555 010 0000"
            defaultValue={profile.contactPhone ?? ''}
          />
        </SettingsRow>
        <SettingsRow
          id="org-website"
          label="Website"
          hint="We add https:// if you leave it out."
        >
          <IconInput
            icon={Globe}
            id="org-website"
            name="websiteUrl"
            type="text"
            inputMode="url"
            maxLength={300}
            placeholder="example.com"
            defaultValue={profile.websiteUrl ?? ''}
          />
        </SettingsRow>
        <SettingsRow id="org-address" label="Address">
          <div className="relative">
            <MapPin
              className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4"
              aria-hidden
            />
            <Textarea
              id="org-address"
              name="address"
              rows={3}
              maxLength={500}
              className="pl-10"
              placeholder="Street, city, postcode"
              defaultValue={profile.address ?? ''}
            />
          </div>
        </SettingsRow>
      </SettingsCard>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          {status ? (
            <AdminFormStatus
              error={status.ok ? null : status.text}
              notice={status.ok ? status.text : null}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              {dirty ? 'You have unsaved changes.' : 'No unsaved changes.'}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={saving || !dirty}
            onClick={() => {
              setStatus(null);
              setDirty(false);
              setFormKey((key) => key + 1);
            }}
          >
            Discard
          </Button>
          <AdminSubmitButton pending={saving} disabled={!dirty}>
            Save changes
          </AdminSubmitButton>
        </div>
      </div>
    </form>
  );
}
