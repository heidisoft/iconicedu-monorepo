'use client';

import * as React from 'react';
import type { EffectiveRowVM, PriceAdjustmentUnit } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldLegend,
  FieldSet,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { Plus } from 'lucide-react';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';

/**
 * Parts shared by the screens that edit effective-dated billing settings (Payments
 * settings and each subject's page): a list of what is in effect and scheduled, and a
 * dialog that publishes a change as a new version with a date and a reason.
 *
 * Money is entered in major units and sent as minor units (x100), and percentages are
 * sent as basis points (x100). Currencies without two minor digits are not supported.
 */

export type Fields = Record<string, string | string[]>;

export const toMinor = (value: string) => Math.round(Number(value) * 100);
export const toBasisPoints = (value: string) => Math.round(Number(value) * 100);
export const fromMinor = (minor: number) => (minor / 100).toFixed(2);
export const percentLabel = (basisPoints: number) => `${basisPoints / 100}%`;
export const optionalInt = (value: string | undefined) =>
  value === undefined || value === '' ? undefined : Number(value);
/** A percentage field as basis points; empty keeps the default. */
export const optionalBps = (value: string | undefined) =>
  value === undefined || value === '' ? undefined : Math.round(Number(value) * 100);
export const optionalMinor = (value: string | undefined) =>
  value === undefined || value === '' ? undefined : toMinor(value);
export const optionalMajor = (minor: number | undefined) =>
  minor === undefined ? undefined : fromMinor(minor);

export function readFields(form: HTMLFormElement): Fields {
  const fields: Fields = {};
  const data = new FormData(form);
  for (const key of new Set(data.keys())) {
    const values = data.getAll(key).map(String);
    fields[key] = values.length > 1 || key.endsWith('[]') ? values : values[0]!;
  }
  return fields;
}

export const text = (fields: Fields, key: string) => {
  const value = fields[key];
  return typeof value === 'string' ? value.trim() : '';
};

export function Field({
  label,
  name,
  type = 'text',
  defaultValue,
  required,
  step,
  min,
  placeholder,
  suffix,
}: {
  label: string;
  name: string;
  type?: string;
  defaultValue?: string | number;
  required?: boolean;
  step?: string;
  min?: string;
  placeholder?: string;
  /** A unit shown after the input, e.g. "days" or the currency code. */
  suffix?: string;
}) {
  const id = React.useId();
  const input = (
    <Input
      id={id}
      name={name}
      type={type}
      step={step}
      min={min}
      placeholder={placeholder}
      defaultValue={defaultValue}
      required={required}
      className={suffix ? 'min-w-0 flex-1' : undefined}
    />
  );
  return (
    <AdminField id={id} label={label} required={required}>
      {suffix ? (
        <div className="flex items-center gap-2">
          {input}
          <span className="text-muted-foreground shrink-0 text-sm">{suffix}</span>
        </div>
      ) : (
        input
      )}
    </AdminField>
  );
}

/** A titled group of related fields that spans the form's columns. */
export function Group({
  legend,
  description,
  children,
}: {
  legend: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <FieldSet className="gap-3 rounded-xl border border-border/60 p-4 sm:col-span-2">
      <FieldLegend variant="label" className="mb-0">
        {legend}
      </FieldLegend>
      {description ? (
        <p className="text-muted-foreground -mt-1 text-xs">{description}</p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </FieldSet>
  );
}

export function Select({
  label,
  name,
  options,
  defaultValue,
}: {
  label: string;
  name: string;
  options: Array<{ value: string; label: string }>;
  defaultValue?: string;
}) {
  const id = React.useId();
  return (
    <AdminField id={id} label={label}>
      <AdminNativeSelect id={id} name={name} defaultValue={defaultValue}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </AdminNativeSelect>
    </AdminField>
  );
}

export function Check({
  label,
  name,
  value = 'true',
  defaultChecked,
}: {
  label: string;
  name: string;
  value?: string;
  defaultChecked?: boolean;
}) {
  const id = React.useId();
  return (
    <AdminToggleField id={id} label={label}>
      <AdminNativeCheckbox
        id={id}
        name={name}
        value={value}
        defaultChecked={defaultChecked}
      />
    </AdminToggleField>
  );
}

/** A table column of a settings list. */
export type Column<T> = {
  header: string;
  cell: (row: T) => React.ReactNode;
  className?: string;
};

const DIALOG_NOTE =
  'Saved as a new version from the date you choose. Earlier versions stay on record.';

/**
 * The form for one change, in a dialog. Every change carries an effective date and a
 * reason, so they are added here rather than by each section.
 */
function PublishDialog({
  title,
  description = DIALOG_NOTE,
  submitLabel,
  today,
  onSubmit,
  onClose,
  onDone,
  children,
}: {
  title: string;
  description?: string;
  submitLabel: string;
  today: string;
  /** Resolves to a message to show instead of the default "Saved". */
  onSubmit: (fields: Fields) => Promise<void | string>;
  onClose: () => void;
  onDone: (message: string) => void;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError(null);
    try {
      const saved = await onSubmit(readFields(form));
      onDone(saved || 'Saved. The change applies from its effective date.');
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message
          ? failure.message
          : 'Could not save this change.',
      );
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form className="space-y-4" onSubmit={submit} aria-label={title}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <AdminFieldGroup columns={2}>
            {children}
            <Field
              label="Effective from"
              name="effectiveFrom"
              type="date"
              defaultValue={today}
              required
            />
            <Field label="Reason for the change" name="reason" required />
          </AdminFieldGroup>
          <AdminFormStatus error={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <AdminSubmitButton pending={busy}>{submitLabel}</AdminSubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A secondary change made from a section's header, such as taking a rate from Stripe. */
type ExtraAction = {
  label: string;
  title: string;
  description: string;
  submitLabel: string;
  onSubmit: (fields: Fields) => Promise<void | string>;
  fields: React.ReactNode;
};

/**
 * One kind of setting as a list, like the users and classrooms pages: what is in effect
 * and what is scheduled in a table, and a button that adds a change in a dialog. Editing
 * a row opens the same form filled from that row, published as a new version.
 */
export function Section<T extends EffectiveRowVM>({
  title,
  description,
  addLabel,
  changeTitle,
  submitLabel,
  rows,
  columns,
  rowName,
  empty,
  newSeed = null,
  onSubmit,
  today,
  extraAction,
  readOnly = false,
  children,
}: {
  title: string;
  description: string;
  /** The add button, e.g. "New offering". */
  addLabel: string;
  /** The dialog title when changing an existing row, e.g. "Change offering". */
  changeTitle: string;
  submitLabel: string;
  rows: T[];
  columns: Column<T>[];
  /** Names a row for the edit button's accessible name. */
  rowName: (row: T) => string;
  empty: string;
  /** Fills a new change's form, e.g. from the settings in effect. */
  newSeed?: T | null;
  onSubmit: (fields: Fields) => Promise<void | string>;
  today: string;
  extraAction?: ExtraAction;
  /** Show what is in effect without offering changes. */
  readOnly?: boolean;
  /** The form fields, filled from the row being changed (or `newSeed`). */
  children: (seed: T | null) => React.ReactNode;
}) {
  const [editing, setEditing] = React.useState<{ row: T | null } | null>(null);
  const [extraOpen, setExtraOpen] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const done = (message: string) => {
    setEditing(null);
    setExtraOpen(false);
    setNotice(message);
  };

  return (
    <AdminEditorPanel
      title={title}
      description={description}
      actions={
        readOnly ? undefined : (
          <>
            {extraAction && (
              <Button size="sm" variant="outline" onClick={() => setExtraOpen(true)}>
                {extraAction.label}
              </Button>
            )}
            <Button size="sm" onClick={() => setEditing({ row: null })}>
              <Plus className="size-4" aria-hidden />
              {addLabel}
            </Button>
          </>
        )
      }
    >
      <AdminFormStatus notice={notice} />
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center">
          <p className="text-muted-foreground text-sm">{empty}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table className={ADMIN_TABLE_CLASS} aria-label={title}>
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Status
                </TableHead>
                {columns.map((column) => (
                  <TableHead
                    key={column.header}
                    className={cn(ADMIN_TABLE_HEAD_CLASS, column.className)}
                  >
                    {column.header}
                  </TableHead>
                ))}
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} className={ADMIN_TABLE_ROW_CLASS}>
                  <TableCell className="py-3 pl-6">
                    <Badge variant={row.current ? 'default' : 'secondary'}>
                      {row.current ? 'In effect' : `From ${row.effectiveFrom}`}
                    </Badge>
                  </TableCell>
                  {columns.map((column) => (
                    <TableCell key={column.header} className={column.className}>
                      {column.cell(row)}
                    </TableCell>
                  ))}
                  <TableCell className="pr-6">
                    {!readOnly && (
                      <AdminRowActions
                        name={rowName(row)}
                        editTitle="Change, starting from this version"
                        onEdit={() => setEditing({ row })}
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {editing && (
        <PublishDialog
          title={editing.row ? changeTitle : addLabel}
          submitLabel={submitLabel}
          today={today}
          onSubmit={onSubmit}
          onClose={() => setEditing(null)}
          onDone={done}
        >
          {children(editing.row ?? newSeed)}
        </PublishDialog>
      )}
      {extraAction && extraOpen && (
        <PublishDialog
          title={extraAction.title}
          description={extraAction.description}
          submitLabel={extraAction.submitLabel}
          today={today}
          onSubmit={extraAction.onSubmit}
          onClose={() => setExtraOpen(false)}
          onDone={done}
        >
          {extraAction.fields}
        </PublishDialog>
      )}
    </AdminEditorPanel>
  );
}

export const muted = (value: React.ReactNode) => (
  <span className="text-muted-foreground">{value}</span>
);

export const dated = (fields: Fields) => ({
  effectiveFrom: text(fields, 'effectiveFrom'),
  reason: text(fields, 'reason'),
});

/** The `amount` field in the units the API stores for `unit`. */
export const amountOf = (fields: Fields, unit: string) =>
  unit === 'percentage'
    ? toBasisPoints(text(fields, 'amount'))
    : toMinor(text(fields, 'amount'));

/** An amount for reading: "USD 12.00" or "20%". */
export const adjustment = (
  currency: string,
  unit: PriceAdjustmentUnit | null,
  amount: number,
) => (unit === 'percentage' ? percentLabel(amount) : `${currency} ${fromMinor(amount)}`);

/** An amount as its input shows it. */
export const amountInput = (unit: PriceAdjustmentUnit | null, amount: number) =>
  unit === 'percentage' ? String(amount / 100) : fromMinor(amount);

/** The row in effect today, if any. */
export const currentOf = <T extends EffectiveRowVM>(rows: readonly T[]): T | null =>
  rows.find((row) => row.current) ?? null;
