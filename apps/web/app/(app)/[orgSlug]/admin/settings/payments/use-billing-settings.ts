'use client';

import * as React from 'react';
import type { BillingSettingsOverviewVM } from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; data: BillingSettingsOverviewVM }
  | { kind: 'error'; message: string };

/** Publishes one change under `/billing/:orgId`, then reloads what is in effect. */
export type PublishBillingSetting = (
  path: string,
  body: Record<string, unknown>,
) => Promise<void>;

/** The billing settings in effect and scheduled. Pass `enabled: false` to skip loading. */
export function useBillingSettings(orgId: string, enabled = true) {
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });
  const base = `/billing/${encodeURIComponent(orgId)}`;

  const refresh = React.useCallback(async () => {
    try {
      const api = createApiClient(createSupabaseBrowserClient());
      const data = await api.get<BillingSettingsOverviewVM>(
        `${base}/settings/overview`,
        undefined,
        { cache: 'no-store' },
      );
      setLoad({ kind: 'ready', data });
    } catch {
      setLoad({
        kind: 'error',
        message: 'Could not load billing settings. You need the billing permission.',
      });
    }
  }, [base]);

  React.useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  const publish: PublishBillingSetting = async (path, body) => {
    const api = createApiClient(createSupabaseBrowserClient());
    await api.post(`${base}${path}`, body);
    await refresh();
  };

  return { load, publish, refresh };
}
