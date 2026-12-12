'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Switch } from '@iconicedu/ui-web';
import { AdminSwitchField } from '@iconicedu/web/components/admin/admin-form';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/**
 * Full billing access: an owner's per-person grant of every billing permission,
 * beside the role switches. Roles can carry part of billing instead (ADR-014).
 * Each change is recorded in the billing audit log.
 */
export function OrganizationGrants({
  orgId,
  accountId,
  eligibleForBilling,
}: {
  orgId: string;
  accountId: string;
  eligibleForBilling: boolean;
}) {
  const api = useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const path = `/billing/${encodeURIComponent(orgId)}/staff`;
  const [accounts, setAccounts] = useState<string[]>();
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void api
      .get<{ accountIds: string[] }>(path, {}, { cache: 'no-store' })
      .then(({ accountIds }) => {
        if (active) setAccounts(accountIds);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiHttpError && err.status === 403) setForbidden(true);
        else setError('Could not load billing access.');
      });
    return () => {
      active = false;
    };
  }, [api, path]);

  const granted = accounts?.includes(accountId) ?? false;

  async function change(next: boolean) {
    if (saving || !accounts) return;
    setSaving(true);
    setError('');
    try {
      await api.put(`${path}/${encodeURIComponent(accountId)}`, { granted: next });
      setAccounts((current) =>
        next
          ? [...(current ?? []), accountId]
          : current?.filter((id) => id !== accountId),
      );
    } catch (err) {
      setError(
        err instanceof ApiHttpError ? err.message : 'Could not update billing access.',
      );
    } finally {
      setSaving(false);
    }
  }

  const id = `billing-access-${accountId}`;
  // Someone who is no longer staff can still lose access, never gain it.
  const lockReason = forbidden
    ? 'Only owners can change billing access.'
    : !granted && !eligibleForBilling
      ? 'Only owners, admins and staff can have billing access.'
      : null;

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-semibold">Billing</legend>
      <AdminSwitchField
        id={id}
        label="Full billing access"
        description={
          lockReason ??
          'Every billing permission, whatever their role. To give part of billing, use a role. Changes are recorded in the billing audit log.'
        }
      >
        {(saving || (!accounts && !forbidden && !error)) && (
          <Loader2
            className="size-4 animate-spin text-muted-foreground"
            aria-label="Loading"
          />
        )}
        <Switch
          id={id}
          checked={granted}
          disabled={!accounts || saving || Boolean(lockReason)}
          onCheckedChange={(next) => void change(next)}
        />
      </AdminSwitchField>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
