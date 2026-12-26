'use client';

import * as React from 'react';
import Link from 'next/link';
import type {
  AcademyCurrencyVM,
  SetAcademyCurrencyPayload,
} from '@iconicedu/shared-types';
import { Input } from '@iconicedu/ui-web';
import { currencyDisplayName, currencyOptionsWith } from '@iconicedu/utils';
import {
  AdminFormStatus,
  AdminNativeSelect,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import {
  AdminSettingsCard,
  AdminSettingsRow,
} from '@iconicedu/web/components/admin/admin-settings-card';
import { useAdminMenuOptions } from '@iconicedu/web/components/admin/admin-area-menu';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Api = {
  load: () => Promise<AcademyCurrencyVM>;
  save: (input: SetAcademyCurrencyPayload) => Promise<AcademyCurrencyVM>;
};

function academyCurrencyApi(orgId: string): Api {
  const path = `/billing/${encodeURIComponent(orgId)}/settings/academy-currency`;
  const api = () => createApiClient(createSupabaseBrowserClient());
  return {
    load: () => api().get<AcademyCurrencyVM>(path, undefined, { cache: 'no-store' }),
    save: (input) => api().put<AcademyCurrencyVM>(path, input),
  };
}

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const named = (currency: string) => `${currency} · ${currencyDisplayName(currency)}`;

/**
 * ADR-040 §9: the currency prices, ledgers and payouts are kept in. Staff with
 * billing settings may change it until the first booking or payment; from then on
 * it is shown with the reason it can't change.
 */
export function AcademyCurrencyCard({
  orgId,
  api: given,
}: {
  orgId: string;
  /** Test seam. */
  api?: Api;
}) {
  const api = React.useMemo(() => given ?? academyCurrencyApi(orgId), [given, orgId]);
  const menu = useAdminMenuOptions();
  const [view, setView] = React.useState<AcademyCurrencyVM | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [choice, setChoice] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [status, setStatus] = React.useState<{ ok: boolean; text: string } | null>(null);

  React.useEffect(() => {
    let active = true;
    api
      .load()
      .then((loaded) => {
        if (!active) return;
        setView(loaded);
        setChoice(loaded.currency ?? '');
      })
      .catch(
        (error) =>
          active &&
          setLoadError(errorText(error, 'Could not load the academy currency.')),
      );
    return () => {
      active = false;
    };
  }, [api]);

  const description =
    'Every price, bill, credit balance and tutor payout is kept in it. Families may also pay in the currencies you switch on under Payments → Currencies.';

  if (loadError)
    return (
      <AdminSettingsCard title="Academy currency" description={description}>
        <p role="alert" className="px-5 py-4 text-sm sm:px-6">
          {loadError}
        </p>
      </AdminSettingsCard>
    );
  if (!view)
    return (
      <AdminSettingsCard title="Academy currency" description={description}>
        <p role="status" className="text-muted-foreground px-5 py-4 text-sm sm:px-6">
          Loading the academy currency…
        </p>
      </AdminSettingsCard>
    );

  const payments = `${menu?.basePath ?? ''}/admin/settings/payments/billing`;
  const changed = choice !== '' && choice !== view.currency;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed) return;
    setSaving(true);
    setStatus(null);
    try {
      const saved = await api.save({ currency: choice, reason: reason.trim() });
      setView(saved);
      setChoice(saved.currency ?? '');
      setReason('');
      setStatus({ ok: true, text: `The academy currency is now ${saved.currency}.` });
    } catch (error) {
      setStatus({ ok: false, text: errorText(error, 'Could not change the currency.') });
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminSettingsCard title="Academy currency" description={description}>
      {view.currency === null ? (
        <AdminSettingsRow label="Currency">
          <p className="text-sm">
            Not set yet. Choose it when you{' '}
            <Link href={payments} className="underline underline-offset-4">
              set up billing
            </Link>
            .
          </p>
        </AdminSettingsRow>
      ) : view.canChange ? (
        <form aria-label="Academy currency" onSubmit={(event) => void submit(event)}>
          <AdminSettingsRow
            id="academy-currency"
            label="Currency"
            hint="You can change it until the first booking or payment. Prices you have set keep their amounts, so check them after a change."
          >
            <AdminNativeSelect
              id="academy-currency"
              value={choice}
              onChange={(event) => {
                setChoice(event.target.value);
                setStatus(null);
              }}
            >
              {currencyOptionsWith(view.currency).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </AdminNativeSelect>
          </AdminSettingsRow>
          {changed ? (
            <AdminSettingsRow id="academy-currency-reason" label="Reason for the change">
              <Input
                id="academy-currency-reason"
                required
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </AdminSettingsRow>
          ) : null}
          <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <AdminFormStatus
              error={status && !status.ok ? status.text : null}
              notice={status?.ok ? status.text : null}
            />
            <AdminSubmitButton
              className="sm:ml-auto"
              pending={saving}
              disabled={!changed || !reason.trim()}
            >
              Change currency
            </AdminSubmitButton>
          </div>
        </form>
      ) : (
        <AdminSettingsRow
          label="Currency"
          hint={
            view.locked
              ? 'It can’t change after the first booking or payment: prices, ledgers and payouts are kept in it.'
              : 'Only staff who manage billing settings can change it.'
          }
        >
          <p className="text-sm" aria-label="Academy currency">
            {named(view.currency)}
          </p>
          {status?.ok ? <AdminFormStatus notice={status.text} /> : null}
        </AdminSettingsRow>
      )}
    </AdminSettingsCard>
  );
}
