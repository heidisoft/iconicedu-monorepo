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
 * ADR-035: the currencies families may pay in, and the step each currency's
 * prices round up to. The academy currency is always enabled; staff may change
 * only its step.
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
  const regionalId = React.useId();
  const taken = new Set(data.currencies.map((row) => row.currency));
  // ADR-040 §9: tutors by the currency they are paid in this month.
  const tutorCounts = data.tutorCounts ?? {};
  const tutorOnly = Object.entries(tutorCounts)
    .filter(([currency, tutors]) => tutors > 0 && !taken.has(currency))
    .sort(([a], [b]) => a.localeCompare(b));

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
      enabled: editing?.row?.academy ? true : fields.get('enabled') === 'on',
      ...(editing?.row?.academy ? {} : { regional: fields.get('regional') === 'on' }),
      roundingStepMinor: step,
      reason: String(fields.get('reason') ?? '').trim(),
    };
    setBusy(true);
    setFormError(null);
    try {
      await publish('/pricing/family-currencies', { ...body });
      setNotice(
        editing?.row?.academy
          ? `${currency} prices now round up to the new step.`
          : body.enabled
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
      description={`Families pay in one currency, chosen from the ones you enable. ${data.academyCurrency} is your academy currency and is always enabled. Set prices in each currency under Pricing for exact amounts; where you have not, your ${data.academyCurrency} price is used at the month's locked exchange rate. Every price families see rounds up to its currency's step, so they see 12 rather than 11.54. Choose currencies your Stripe account can charge, ideally ones it pays out in.`}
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
              <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Tutors paid</TableHead>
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
                  {item.regional ? (
                    <Badge variant="outline" className="ml-1">
                      Regional prices
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell className="tabular-nums">
                  {formatMinorMoney(item.roundingStepMinor, item.currency)}
                  {item.roundingStepIsDefault ? (
                    <span className="text-muted-foreground"> (default)</span>
                  ) : null}
                </TableCell>
                <TableCell className="tabular-nums">{item.familyCount}</TableCell>
                <TableCell className="tabular-nums">
                  {tutorCounts[item.currency] ?? 0}
                </TableCell>
                <TableCell className="pr-6">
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
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {tutorOnly.length ? (
        <p className="text-muted-foreground text-sm">
          Tutors are also paid in{' '}
          {tutorOnly.map(([currency, tutors]) => `${currency} (${tutors})`).join(', ')},
          which families can’t pay in. A tutor’s pay currency is set on their page in
          Users.
        </p>
      ) : null}

      {data.review.length ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Families to review</h3>
          <p className="text-xs text-muted-foreground">
            Billed in a currency that neither their country nor any saved card uses. This
            may be normal, such as a family living abroad. Change a family&apos;s currency
            from its billing page if it shouldn&apos;t have it.
          </p>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table className={ADMIN_TABLE_CLASS} aria-label="Families to review">
              <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
                <TableRow>
                  <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                    Family
                  </TableHead>
                  <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Currency</TableHead>
                  <TableHead className={ADMIN_TABLE_HEAD_CLASS}>Country</TableHead>
                  <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6')}>
                    Card countries
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.review.map((family) => (
                  <TableRow key={family.familyId} className={ADMIN_TABLE_ROW_CLASS}>
                    <TableCell className="py-3 pl-6 font-medium">
                      {family.familyName}
                    </TableCell>
                    <TableCell>
                      {family.currency}
                      {family.regional ? (
                        <Badge variant="outline" className="ml-1">
                          Regional
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell>{family.profileCountry ?? 'Not set'}</TableCell>
                    <TableCell className="pr-6">
                      {family.cardCountries.length
                        ? family.cardCountries.join(', ')
                        : 'No saved card'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      ) : null}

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
                  {row?.academy
                    ? 'Prices are rounded up to this step when classes are booked. Classes already booked keep their price.'
                    : 'Turning a currency off stops new families choosing it. Families already billed in it keep it until they or staff change it.'}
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
              {row?.academy ? null : (
                <label htmlFor={enabledId} className="flex items-center gap-2 text-sm">
                  <input
                    id={enabledId}
                    name="enabled"
                    type="checkbox"
                    defaultChecked={row?.enabled ?? true}
                  />
                  Families can choose this currency
                </label>
              )}
              {row?.academy ? null : (
                <label htmlFor={regionalId} className="flex items-start gap-2 text-sm">
                  <input
                    id={regionalId}
                    name="regional"
                    type="checkbox"
                    className="mt-1"
                    defaultChecked={row?.regional ?? false}
                  />
                  <span>
                    Regional prices
                    <span className="block text-xs text-muted-foreground">
                      Prices here are lower than your {data.academyCurrency} prices at the
                      exchange rate. Families can choose it only with a saved card issued
                      in a country that uses it; staff can still move a family.
                    </span>
                  </span>
                </label>
              )}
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
