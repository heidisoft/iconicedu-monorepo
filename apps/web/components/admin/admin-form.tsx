'use client';

import * as React from 'react';
import { Loader2 } from 'lucide-react';

import {
  Button,
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

/**
 * The shared pieces of every admin form (see "Admin forms" in
 * docs/codebase/CONVENTIONS.md). Fields themselves use the ui-web `Field`
 * primitives; these keep the parts around them the same on every page.
 */

/**
 * The fields of a form or section, evenly spaced. `columns={2}` puts short
 * fields side by side from the small breakpoint; a field that should span
 * both columns takes `className="sm:col-span-2"`.
 */
export function AdminFieldGroup({
  columns = 1,
  className,
  ...props
}: React.ComponentProps<'div'> & { columns?: 1 | 2 }) {
  return (
    <FieldGroup
      className={cn('gap-4', columns === 2 && 'grid sm:grid-cols-2', className)}
      {...props}
    />
  );
}

/**
 * A compact form on one line (filters, a reason and a button on a row): fields
 * keep their natural width and the buttons line up with the inputs.
 */
export const adminFieldRowClass =
  'flex flex-wrap items-end gap-3 [&>[data-slot=field]]:w-auto [&>[data-slot=field]]:min-w-40';

/**
 * One labelled control: label (with a CSS-only marker when `required`, so the
 * label's text stays the field's name), the control,
 * then its description and its error. The control takes the same `id`. When
 * there is an error, a single control child is given `aria-invalid` (which
 * draws the ui-web red outline) and `aria-describedby` pointing at the error,
 * so no form has to wire that up itself.
 */
export function AdminField({
  id,
  label,
  description,
  error,
  required = false,
  className,
  children,
}: {
  id: string;
  label: React.ReactNode;
  description?: React.ReactNode;
  error?: React.ReactNode;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const errorId = `${id}-error`;
  const control =
    error && React.isValidElement<Record<string, unknown>>(children)
      ? React.cloneElement(children, {
          'aria-invalid': children.props['aria-invalid'] ?? true,
          'aria-describedby':
            [children.props['aria-describedby'], errorId].filter(Boolean).join(' ') ||
            undefined,
        })
      : children;
  return (
    <Field data-invalid={error ? true : undefined} className={cn('gap-2', className)}>
      <FieldLabel
        htmlFor={id}
        data-required={required || undefined}
        className="data-[required]:after:-ml-1 data-[required]:after:text-destructive data-[required]:after:content-['*']"
      >
        {label}
      </FieldLabel>
      {control}
      {description ? <FieldDescription>{description}</FieldDescription> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </Field>
  );
}

/**
 * A checkbox or switch with its label beside it. The control comes first and
 * takes the same `id`.
 */
export function AdminToggleField({
  id,
  label,
  description,
  className,
  children,
}: {
  id: string;
  label: React.ReactNode;
  description?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Field orientation="horizontal" className={cn('gap-2', className)}>
      {children}
      <FieldContent>
        <FieldLabel htmlFor={id} className="font-normal">
          {label}
        </FieldLabel>
        {description ? <FieldDescription>{description}</FieldDescription> : null}
      </FieldContent>
    </Field>
  );
}

/**
 * A setting turned on or off: label and description on the left, the switch
 * (and anything beside it, such as a spinner) on the right, in a bordered row.
 * The switch takes the same `id`.
 */
export function AdminSwitchField({
  id,
  label,
  description,
  className,
  children,
}: {
  id: string;
  label: React.ReactNode;
  description?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Field
      orientation="horizontal"
      className={cn('items-start justify-between gap-4 rounded-lg border p-4', className)}
    >
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {description ? <FieldDescription>{description}</FieldDescription> : null}
      </FieldContent>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </Field>
  );
}

/**
 * A native select styled like `Input`. Admin forms that submit `FormData` use
 * it instead of hand-styled `<select>` elements.
 */
/** A chevron like the custom `Select`'s, drawn in the muted text colour. */
const NATIVE_SELECT_STYLE: React.CSSProperties = {
  appearance: 'none',
  WebkitAppearance: 'none',
  backgroundImage:
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23737373' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'right 0.75rem center',
  backgroundSize: '1rem',
  paddingRight: '2.25rem',
};

export function AdminNativeSelect({
  className,
  style,
  ...props
}: React.ComponentProps<'select'>) {
  return (
    <select
      data-slot="admin-native-select"
      style={{ ...NATIVE_SELECT_STYLE, ...style }}
      className={cn(
        'bg-input/30 border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 h-9 w-full min-w-0 rounded-4xl border px-3 text-base outline-none transition-colors focus-visible:ring-[3px] aria-invalid:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        className,
      )}
      {...props}
    />
  );
}

/** A native checkbox sized and coloured for admin forms; use it in `AdminToggleField`. */
export function AdminNativeCheckbox({
  className,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'>) {
  return (
    <input
      type="checkbox"
      data-slot="admin-native-checkbox"
      className={cn('mt-0.5 size-4 shrink-0 accent-primary', className)}
      {...props}
    />
  );
}

/**
 * The row of buttons that ends a form: right-aligned, Cancel (outline) before
 * the primary button. `divider` draws a rule above it, for full-page editors.
 */
export function AdminFormActions({
  divider = false,
  className,
  ...props
}: React.ComponentProps<'div'> & { divider?: boolean }) {
  return (
    <div
      data-slot="admin-form-actions"
      className={cn(
        'flex flex-wrap items-center justify-end gap-2',
        divider && 'border-t border-border/60 pt-4',
        className,
      )}
      {...props}
    />
  );
}

/**
 * The form's primary button. While `pending`, it is disabled, marked busy and
 * shows a spinner with `pendingLabel` (or its normal label).
 */
export function AdminSubmitButton({
  pending = false,
  pendingLabel,
  disabled,
  children,
  type = 'submit',
  ...props
}: React.ComponentProps<typeof Button> & {
  pending?: boolean;
  pendingLabel?: React.ReactNode;
}) {
  return (
    <Button type={type} disabled={disabled || pending} aria-busy={pending} {...props}>
      {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
      {pending && pendingLabel ? pendingLabel : children}
    </Button>
  );
}

/**
 * The form-level result line: an error announced as an alert, or a quiet
 * confirmation. Errors about one field belong in that field's `FieldError`.
 */
export function AdminFormStatus({
  error,
  notice,
  className,
}: {
  error?: string | null;
  notice?: string | null;
  className?: string;
}) {
  if (!error && !notice) return null;
  return (
    <>
      {error ? (
        <p
          role="alert"
          data-slot="admin-form-error"
          className={cn('text-sm text-destructive', className)}
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          data-slot="admin-form-notice"
          className={cn('text-sm text-muted-foreground', className)}
        >
          {notice}
        </p>
      ) : null}
    </>
  );
}

/**
 * The bar under a settings form that saves as a whole: whether anything is unsaved
 * (or how the last save went), Discard, and Save. Save and Discard wait for a change.
 */
export function AdminSaveBar({
  dirty,
  pending = false,
  error,
  notice,
  onDiscard,
  saveLabel = 'Save',
}: {
  dirty: boolean;
  pending?: boolean;
  error?: string | null;
  notice?: string | null;
  onDiscard: () => void;
  saveLabel?: string;
}) {
  return (
    <AdminFormActions divider className="justify-between">
      <div className="min-w-0">
        {error || notice ? (
          <AdminFormStatus error={error} notice={notice} />
        ) : (
          <p className="text-muted-foreground text-sm">
            {dirty ? 'You have unsaved changes.' : 'No unsaved changes.'}
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={pending || !dirty}
          onClick={onDiscard}
        >
          Discard
        </Button>
        <AdminSubmitButton pending={pending} pendingLabel="Saving" disabled={!dirty}>
          {saveLabel}
        </AdminSubmitButton>
      </div>
    </AdminFormActions>
  );
}
