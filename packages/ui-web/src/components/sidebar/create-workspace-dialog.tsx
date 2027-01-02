'use client';

import * as React from 'react';
import {
  normalizeWorkspaceSlug,
  WORKSPACE_NAME_MAX_LENGTH,
  WORKSPACE_SLUG_MAX_LENGTH,
  workspaceSlugError,
  type CreateWorkspaceInput,
} from '@iconicedu/shared-types';
import {
  currencyOptions,
  getBrowserTimezone,
  getTimezoneOptions,
} from '@iconicedu/utils';

import { Button } from '@iconicedu/ui-web/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iconicedu/ui-web/ui/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@iconicedu/ui-web/ui/field';
import { Input } from '@iconicedu/ui-web/ui/input';
import { Textarea } from '@iconicedu/ui-web/ui/textarea';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type FieldName = keyof CreateWorkspaceInput;
type FieldErrors = Partial<Record<FieldName, string>>;

/** Top to bottom, so the first problem on the form is the one focused. */
function findErrors(input: CreateWorkspaceInput): FieldErrors {
  const slugError = input.name ? workspaceSlugError(input.slug) : null;
  return {
    ...(input.name ? null : { name: 'Enter a name for the workspace.' }),
    ...(slugError ? { slug: slugError } : null),
    ...(input.timezone ? null : { timezone: 'Choose a timezone.' }),
    ...(input.currency ? null : { currency: 'Choose a currency.' }),
    ...(EMAIL.test(input.contactEmail)
      ? null
      : { contactEmail: 'Enter a valid contact email.' }),
  };
}

function FormField({
  id,
  label,
  hint,
  error,
  optional = false,
  className,
  children,
}: {
  id: string;
  label: string;
  hint?: React.ReactNode;
  error?: string;
  optional?: boolean;
  className?: string;
  children: React.ReactElement<React.AriaAttributes & { id?: string }>;
}) {
  const noteId = `${id}-note`;
  return (
    <Field data-invalid={error ? true : undefined} className={className}>
      <FieldLabel htmlFor={id}>
        {label}
        {optional ? (
          <span className="text-muted-foreground font-normal" aria-hidden="true">
            (optional)
          </span>
        ) : null}
      </FieldLabel>
      {React.cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-required': optional ? undefined : true,
        'aria-describedby': error || hint ? noteId : undefined,
      })}
      {error ? (
        <FieldError id={noteId}>{error}</FieldError>
      ) : hint ? (
        <FieldDescription id={noteId}>{hint}</FieldDescription>
      ) : null}
    </Field>
  );
}

/** Native, because it handles hundreds of options well, also on phones. */
function NativeSelect(props: React.ComponentProps<'select'>) {
  return (
    <select
      className="bg-input/30 border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 h-9 w-full min-w-0 rounded-4xl border px-3 text-base outline-none transition-colors focus-visible:ring-[3px] aria-invalid:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"
      {...props}
    />
  );
}

function CreateWorkspaceForm({
  onCreate,
  onCancel,
  onSavingChange,
  ownerEmail,
}: {
  onCreate: (input: CreateWorkspaceInput) => Promise<void>;
  onCancel: () => void;
  onSavingChange: (isSaving: boolean) => void;
  ownerEmail?: string | null;
}) {
  const [name, setName] = React.useState('');
  /** Null while the address still follows the name. */
  const [typedSlug, setTypedSlug] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [failure, setFailure] = React.useState<string | null>(null);
  const id = React.useId();
  const slug = normalizeWorkspaceSlug(typedSlug ?? name);
  const { timezones, browserTimezone } = React.useMemo(() => {
    const options = getTimezoneOptions().map((option) => option.name);
    const browser = getBrowserTimezone() ?? '';
    return {
      browserTimezone: browser,
      timezones: browser && !options.includes(browser) ? [browser, ...options] : options,
    };
  }, []);

  const setSaving = (next: boolean) => {
    setIsSaving(next);
    onSavingChange(next);
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: FieldName) => String(data.get(key) ?? '').trim();
    const input: CreateWorkspaceInput = {
      name: value('name'),
      slug,
      timezone: value('timezone'),
      currency: value('currency'),
      contactEmail: value('contactEmail'),
      contactPhone: value('contactPhone') || null,
      websiteUrl: value('websiteUrl') || null,
      address: value('address') || null,
    };
    const problems = findErrors(input);
    setErrors(problems);
    setFailure(null);
    const [first] = Object.keys(problems);
    if (first) {
      form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setSaving(true);
    try {
      // Stays busy on success: the app is already opening the new workspace.
      await onCreate(input);
    } catch (cause) {
      setFailure(
        cause instanceof Error && cause.message
          ? cause.message
          : 'Unable to create the workspace. Please try again.',
      );
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col gap-5" noValidate>
      <div className="-mx-6 flex min-h-0 flex-col gap-7 overflow-y-auto px-6 py-1">
        <FieldGroup className="grid gap-5 sm:grid-cols-2">
          <FormField id={`${id}-name`} label="Name" error={errors.name}>
            <Input
              name="name"
              value={name}
              maxLength={WORKSPACE_NAME_MAX_LENGTH}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
              autoFocus
            />
          </FormField>
          <FormField
            id={`${id}-slug`}
            label="Web address"
            error={errors.slug}
            hint={`Pages will start with /${slug || 'address'}. It can’t be changed later.`}
          >
            <Input
              name="slug"
              value={typedSlug ?? slug}
              maxLength={WORKSPACE_SLUG_MAX_LENGTH}
              onChange={(event) => setTypedSlug(event.target.value)}
              onBlur={() =>
                setTypedSlug((typed) => normalizeWorkspaceSlug(typed ?? '') || null)
              }
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
            />
          </FormField>
          <FormField
            id={`${id}-timezone`}
            label="Timezone"
            error={errors.timezone}
            hint="Billing dates follow it too."
          >
            <NativeSelect name="timezone" defaultValue={browserTimezone}>
              <option value="">Choose a timezone</option>
              {timezones.map((timezone) => (
                <option key={timezone} value={timezone}>
                  {timezone}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField
            id={`${id}-currency`}
            label="Currency"
            error={errors.currency}
            hint="For prices, invoices and tutor pay."
          >
            <NativeSelect name="currency" defaultValue="">
              <option value="">Choose a currency</option>
              {currencyOptions().map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </FieldGroup>
        <FieldSet className="gap-4">
          <FieldLegend className="mb-4">How families and staff reach you</FieldLegend>
          <FieldGroup className="grid gap-5 sm:grid-cols-2">
            <FormField
              id={`${id}-email`}
              label="Contact email"
              error={errors.contactEmail}
            >
              <Input
                name="contactEmail"
                type="email"
                maxLength={254}
                defaultValue={ownerEmail ?? ''}
                autoComplete="off"
              />
            </FormField>
            <FormField id={`${id}-phone`} label="Phone" optional>
              <Input name="contactPhone" type="tel" maxLength={40} autoComplete="off" />
            </FormField>
            <FormField
              id={`${id}-website`}
              label="Website"
              optional
              className="sm:col-span-2"
            >
              <Input
                name="websiteUrl"
                inputMode="url"
                maxLength={300}
                placeholder="example.com"
                autoCapitalize="none"
                autoComplete="off"
              />
            </FormField>
            <FormField
              id={`${id}-address`}
              label="Address"
              optional
              className="sm:col-span-2"
              hint="Suggested for receipts when you set them up."
            >
              <Textarea
                name="address"
                rows={2}
                maxLength={500}
                placeholder="Street, city, postcode"
              />
            </FormField>
          </FieldGroup>
        </FieldSet>
      </div>
      {failure ? (
        <p role="alert" className="text-destructive text-sm">
          {failure}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSaving}>
          {isSaving ? 'Creating…' : 'Create workspace'}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Creates a workspace, ready to use, with the person as its owner. */
export function CreateWorkspaceDialog({
  open,
  onOpenChange,
  onCreate,
  ownerEmail,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (input: CreateWorkspaceInput) => Promise<void>;
  /** Suggested as the contact email. */
  ownerEmail?: string | null;
}) {
  // Closing mid-way would hide whether the workspace was made.
  const isSaving = React.useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!isSaving.current) onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create workspace</DialogTitle>
          <DialogDescription>
            A workspace has its own people, classrooms, billing and settings. You will be
            its owner, and can change everything here later except the web address.
          </DialogDescription>
        </DialogHeader>
        <CreateWorkspaceForm
          onCreate={onCreate}
          onCancel={() => onOpenChange(false)}
          onSavingChange={(next) => {
            isSaving.current = next;
          }}
          ownerEmail={ownerEmail}
        />
      </DialogContent>
    </Dialog>
  );
}
