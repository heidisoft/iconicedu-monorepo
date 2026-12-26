'use client';

import * as React from 'react';
import {
  AUDIT_KEEP_YEARS,
  isAuditKeepYears,
  type AuditKeepYears,
  type AuditRetentionVM,
} from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/**
 * How long the organization keeps its audit log (ADR-031 §7). The minimums always
 * apply: security events 2 years, everything else 7. This can only add to them.
 */
export function AuditRetention({ orgId }: { orgId: string }) {
  const supabase = React.useMemo(() => createSupabaseBrowserClient(), []);
  const path = `/audit/${encodeURIComponent(orgId)}/retention`;
  const [retention, setRetention] = React.useState<AuditRetentionVM | null>(null);
  const [status, setStatus] = React.useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  );

  React.useEffect(() => {
    let live = true;
    createApiClient(supabase)
      .get<AuditRetentionVM>(path, undefined, { cache: 'no-store' })
      .then((data) => live && setRetention(data))
      .catch(() => live && setStatus('error'));
    return () => {
      live = false;
    };
  }, [path, supabase]);

  const save = async (keepYears: AuditKeepYears | null) => {
    setStatus('saving');
    try {
      setRetention(
        await createApiClient(supabase).put<AuditRetentionVM>(path, { keepYears }),
      );
      setStatus('saved');
    } catch {
      setStatus('error');
    }
  };

  if (!retention) {
    return status === 'error' ? (
      <p className="text-sm text-muted-foreground">
        Could not load how long the log is kept.
      </p>
    ) : null;
  }

  return (
    <section className="flex flex-col gap-1" aria-label="Keep the audit log">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Keep the audit log for</span>
        <select
          className="h-8 rounded-md border bg-background px-2 text-sm"
          value={retention.keepYears ?? ''}
          disabled={!retention.canEdit || status === 'saving'}
          onChange={(event) => {
            const years = Number(event.target.value);
            void save(isAuditKeepYears(years) ? years : null);
          }}
        >
          <option value="">The minimum</option>
          {AUDIT_KEEP_YEARS.map((years) => (
            <option key={years} value={years}>
              {`At least ${years} years`}
            </option>
          ))}
        </select>
        <span className="text-muted-foreground" role="status">
          {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : ''}
          {status === 'error' ? 'Could not save. Try again.' : ''}
        </span>
      </label>
      <p className="text-xs text-muted-foreground">
        The minimum keeps sign-in and security changes for 2 years and everything else,
        including billing, for 7.
        {retention.canEdit ? '' : ' Changing this needs the General settings permission.'}
      </p>
    </section>
  );
}
