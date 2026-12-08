'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Badge, Button, Input, Label } from '@iconicedu/ui-web';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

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
  const [notice, setNotice] = useState('');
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
        else setError('Could not load organization permissions.');
      });
    return () => {
      active = false;
    };
  }, [api, path]);

  const granted = accounts?.includes(accountId) ?? false;

  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const reason = String(new FormData(form).get('reason') ?? '').trim();
    if (!reason || saving || !accounts) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.put(`${path}/${encodeURIComponent(accountId)}`, {
        granted: !granted,
        reason,
      });
      setAccounts((current) =>
        granted
          ? current?.filter((id) => id !== accountId)
          : [...(current ?? []), accountId],
      );
      setNotice(granted ? 'Billing access revoked.' : 'Billing access granted.');
      form.reset();
    } catch (err) {
      setError(
        err instanceof ApiHttpError ? err.message : 'Could not update billing access.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="space-y-3 rounded-xl border bg-card p-6"
      aria-labelledby="grants-heading"
    >
      <h2 id="grants-heading" className="text-sm font-semibold">
        Organization permissions
      </h2>
      {forbidden ? (
        <p className="text-sm text-muted-foreground">
          Only organization owners can manage these permissions.
        </p>
      ) : (
        <>
          {!accounts && !error && <p role="status">Loading permissions…</p>}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {accounts && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">Billing access</span>
                <Badge variant="secondary">{granted ? 'Granted' : 'Not granted'}</Badge>
              </div>
              {granted || eligibleForBilling ? (
                <form
                  key={`${accountId}:${granted}`}
                  onSubmit={change}
                  className="flex flex-wrap items-end gap-3"
                >
                  <Label className="grid gap-2">
                    Reason
                    <Input name="reason" maxLength={500} required />
                  </Label>
                  <Button
                    type="submit"
                    variant={granted ? 'outline' : 'default'}
                    disabled={saving}
                  >
                    {granted ? 'Revoke billing access' : 'Grant billing access'}
                  </Button>
                </form>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Billing access is available to owners, admins, and staff.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
