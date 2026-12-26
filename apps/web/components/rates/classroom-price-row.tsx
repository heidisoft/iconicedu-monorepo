'use client';

import type { TutorRateVersionVM } from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import { AdminField } from '@iconicedu/web/components/admin/admin-form';

function today() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * An existing one-family classroom price (ADR-026). Since ADR-035 classroom
 * prices can't be set or changed, only ended, after which the tutor's or the
 * subject's rule applies again.
 */
export function ClassroomPriceRow({
  id,
  title,
  detail,
  price,
  upcoming,
  money,
  canEdit,
  busy,
  editing,
  onToggle,
  onSubmit,
}: {
  id: string;
  title: string;
  detail?: string | null;
  price: TutorRateVersionVM | null;
  upcoming: TutorRateVersionVM | null;
  money: (amount: number) => string;
  canEdit: boolean;
  busy: boolean;
  editing: boolean;
  onToggle: () => void;
  onSubmit: (effectiveFrom: string, reason: string) => void;
}) {
  const formId = `end-classroom-price-${id}`;
  return (
    <li className={editing ? 'bg-muted/30 px-4 py-4 sm:px-5' : 'px-4 py-4 sm:px-5'}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium">{title}</p>
          {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
          {upcoming ? (
            <p className="text-xs text-muted-foreground">
              {upcoming.amountMinor > 0
                ? `Changes to ${money(upcoming.amountMinor)} an hour from ${upcoming.effectiveFrom}`
                : `Ends from ${upcoming.effectiveFrom}`}
            </p>
          ) : null}
        </div>
        <p className="text-sm font-semibold tabular-nums">
          {price ? `${money(price.amountMinor)} an hour` : 'Not started'}
        </p>
        {canEdit ? (
          <Button
            size="sm"
            variant={editing ? 'secondary' : 'outline'}
            aria-expanded={editing}
            aria-controls={formId}
            onClick={onToggle}
          >
            End price
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          id={formId}
          aria-label={`End the family price for ${title}`}
          className="mt-4 grid gap-3 rounded-lg border border-border/60 bg-background p-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            onSubmit(
              String(data.get('effectiveFrom') ?? ''),
              String(data.get('reason') ?? '').trim(),
            );
          }}
        >
          <AdminField id={`${formId}-date`} label="Ends from" required>
            <Input
              id={`${formId}-date`}
              name="effectiveFrom"
              type="date"
              required
              defaultValue={today()}
            />
          </AdminField>
          <AdminField id={`${formId}-reason`} label="Reason" required>
            <Input id={`${formId}-reason`} name="reason" required maxLength={500} />
          </AdminField>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="ghost" size="sm" onClick={onToggle}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              End price
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
