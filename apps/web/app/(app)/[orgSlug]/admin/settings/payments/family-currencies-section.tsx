'use client';

import * as React from 'react';
import type {
  FamilyCurrenciesVM,
  FamilyCurrencyRowVM,
  PublishFamilyCurrencyPayload,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import {
  currencyDisplayName,
  currencyOptions,
  formatMinorMoney,
  majorToMinor,
  minorToMajor,
} from '@iconicedu/utils';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormStatus,
  AdminNativeSelect,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import type { PublishBillingSetting } from './use-billing-settings';

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * ADR-035 phase 3: the currencies families may pay in. The academy currency is
 * always one of them. Prices in another currency are the tutor's pay converted
 * at the month's locked rate plus your pricing rule, rounded up to the step.
 */
export function FamilyCurrenciesSection({
  data,
  publish,
}: {
  data: FamilyCurrenciesVM;
  publish: PublishBillingSetting;
}) {
  // The currency being added (null) or changed.
  const [editing, setEditing] = React.useState<{
    row: FamilyCurrencyRowVM | null;
  } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const currencyId = React.useId();
  const stepId = React.useId();
  const reasonId = React.useId();
  const enabledId = React.useId();
  const taken = new Set(data.currencies.map((row) => row.currency));

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const currency = editing?.row?.currency ?? String(fields.get('currency') ?? '');
    const stepText = String(fields.get('step') ?? '').trim();
    const step = stepText ? majorToMinor(stepText, currency) : null;
    if (!currency) return setFormError('Choose a currency.');
    if (stepText && (step === null || step < 1))
      return setFormError('Enter a rounding step above 0, or leave it empty.');
    const body: PublishFamilyCurrencyPayload = {
      currency,
      enabled: fields.get('enabled') === 'on',
      roundingStepMinor: step,
      reason: String(fields.get('reason') ?? '').trim(),
    };
    setBusy(true);
    setFormError(null);
    try {
      await publish('/pricing/family-currencies', { ...body });
      setNotice(
        body.enabled
          ? `Families can now pay in ${currency}.`
          : `New families can no longer choose ${currency}.`,
      );
      setEditing(null);
    } catch (error) {
      setFormError(errorText(error, 'Could not save the currency.'));
    } finally {
      setBusy(false);
    }
  }

  const row = editing?.row ?? null;
  return (
    <AdminEditorPanel
      title="Currencies"
      description={`Families pay in one currency, chosen from the ones you enable. ${data.academyCurrency} is your academy currency and is always enabled. In any other currency a price is the tutor's pay converted at the month's locked exchange rate plus your pricing rule, rounded up to the currency's step. Amounts you set only in ${data.academyCurrency} are converted the same way. Choose currencies your Stripe account can charge, ideally ones it pays out in, to avoid converting twice.`}
      actions={
        <Button
          size="sm"
          onClick={() => {
            setFormError(null);
            setEditing({ row: null });
          }}
          disabled={busy}
        >
          <Plus className="size-4" aria-hidden />
          Add currency
        </Button>
      }
    >
      <AdminFormStatus notice={notice} />
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table className={ADMIN_TABLE_CLASS} aria-label="Family currencies">
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                Currency
              </TableHead>
              <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Status</TableHead>
              <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Prices round up to</TableHead>
              <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Families</TableHead>
              <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6')}>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.currencies.map((item) => (
              <TableRow key={item.currency} className={ADMIN_TABLE_ROW_CLASS}>
                <TableCell className="py-3 pl-6">
                  <p className="font-medium">{item.currency}</p>
                  <p className="text-muted-foreground text-xs">
                    {currencyDisplayName(item.currency)}
                  </p>
                </TableCell>
                <TableCell>
                  {item.academy ? (
                    <Badge variant="secondary">Academy currency</Badge>
                  ) : item.enabled ? (
                    <Badge variant="secondary">Enabled</Badge>
                  ) : (
                    <Badge variant="outline">Off</Badge>
                  )}
                </TableCell>
                <TableCell className="tabular-nums">
                  {item.academy ? (
                    <span className="text-muted-foreground">Not rounded</span>
                  ) : (
                    <>
                      {formatMinorMoney(item.roundingStepMinor, item.currency)}
                      {item.roundingStepIsDefault ? (
                        <span className="text-muted-foreground"> (default)</span>
                      ) : null}
                    </>
                  )}
                </TableCell>
                <TableCell className="tabular-nums">{item.familyCount}</TableCell>
                <TableCell className="pr-6">
                  {item.academy ? null : (
                    <AdminRowActions
                      name={`the ${item.currency} currency`}
                      editTitle="Change currency"
                      pending={false}
                      disabled={busy}
                      onEdit={() => {
                        setFormError(null);
                        setEditing({ row: item });
                      }}
                    />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {editing && (
        <Dialog open onOpenChange={(next) => !next && !busy && setEditing(null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            <form
              onSubmit={(event) => void save(event)}
              className="space-y-4"
              aria-label={row ? `Change ${row.currency}` : 'Add currency'}
            >
              <DialogHeader>
                <DialogTitle>
                  {row ? `Change ${row.currency}` : 'Add currency'}
                </DialogTitle>
                <DialogDescription>
                  Turning a currency off stops new families choosing it. Families already
                  billed in it keep it until they or staff change it.
                </DialogDescription>
              </DialogHeader>
              <AdminFieldGroup columns={2}>
                {row ? null : (
                  <AdminField id={currencyId} label="Currency" required>
                    <AdminNativeSelect
                      id={currencyId}
                      name="currency"
                      required
                      defaultValue=""
                    >
                      <option value="" disabled>
                        Choose a currency
                      </option>
                      {currencyOptions()
                        .filter((option) => !taken.has(option.value))
                        .map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                    </AdminNativeSelect>
                  </AdminField>
                )}
                <AdminField
                  id={stepId}
                  label="Round prices up to"
                  description="Leave empty for the built-in step."
                >
                  <Input
                    id={stepId}
                    name="step"
                    type="text"
                    inputMode="decimal"
                    defaultValue={
                      row && !row.roundingStepIsDefault
                        ? String(minorToMajor(row.roundingStepMinor, row.currency))
                        : ''
                    }
                  />
                </AdminField>
              </AdminFieldGroup>
              <label htmlFor={enabledId} className="flex items-center gap-2 text-sm">
                <input
                  id={enabledId}
                  name="enabled"
                  type="checkbox"
                  defaultChecked={row?.enabled ?? true}
                />
                Families can choose this currency
              </label>
              <AdminField id={reasonId} label="Reason" required>
                <Input id={reasonId} name="reason" required maxLength={1000} />
              </AdminField>
              <AdminFormStatus error={formError} />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditing(null)}
                  disabled={busy}
                >
                  Cancel
                </Button>
                <AdminSubmitButton pending={busy} disabled={busy}>
                  Save currency
                </AdminSubmitButton>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </AdminEditorPanel>
  );
}
