'use client';

import * as React from 'react';
import { X } from 'lucide-react';
import type { StaffAwayPeriodVM } from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import { formatCalendarDays } from '@iconicedu/utils';

import {
  AdminField,
  AdminFormStatus,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/** When someone is away, so others hear first (ADR-029). Saves each change on its own. */
export function StaffAwayEditor({
  orgId,
  accountId,
  initial,
}: {
  orgId: string;
  /** Someone else's; the reader's own when left out. */
  accountId?: string;
  initial: StaffAwayPeriodVM[];
}) {
  const id = React.useId();
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [periods, setPeriods] = React.useState(initial);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const run = async (change: () => Promise<StaffAwayPeriodVM[]>, done?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      setPeriods(await change());
      done?.();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Something went wrong. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Time away" className="flex flex-col gap-3">
      <div>
        <h4 className="text-sm font-semibold">Time away</h4>
        <p className="text-sm text-muted-foreground">
          {accountId
            ? 'They keep everything they look after. Until they are back, new questions go'
            : 'You keep everything you look after. Until you are back, new questions go'}{' '}
          to the team, or to everyone when there is no team.
        </p>
      </div>
      {periods.length ? (
        <ul className="flex flex-col gap-1">
          {periods.map((period) => (
            <li key={period.id} className="flex items-center gap-2 text-sm">
              <span>{formatCalendarDays(period)}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                aria-label={`Remove ${formatCalendarDays(period)}`}
                onClick={() =>
                  void run(() => staffAssignmentsApi.removeAway(api, orgId, period.id))
                }
              >
                <X className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className={adminFieldRowClass}
        onSubmit={(event) => {
          event.preventDefault();
          void run(
            () => staffAssignmentsApi.addAway(api, { orgId, accountId, from, to }),
            () => {
              setFrom('');
              setTo('');
            },
          );
        }}
      >
        <AdminField id={`${id}-from`} label="First day away">
          <Input
            id={`${id}-from`}
            type="date"
            value={from}
            required
            onChange={(event) => {
              const next = event.target.value;
              setFrom(next);
              // One day until they say otherwise.
              setTo((last) => (last && last >= next ? last : next));
            }}
          />
        </AdminField>
        <AdminField id={`${id}-to`} label="Last day away">
          <Input
            id={`${id}-to`}
            type="date"
            value={to}
            min={from || undefined}
            required
            onChange={(event) => setTo(event.target.value)}
          />
        </AdminField>
        <AdminSubmitButton
          pending={busy}
          pendingLabel="Saving…"
          variant="outline"
          disabled={!from || !to}
        >
          Add time away
        </AdminSubmitButton>
      </form>
      <AdminFormStatus error={error} />
    </section>
  );
}
