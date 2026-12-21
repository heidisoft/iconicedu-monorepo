'use client';

import * as React from 'react';
import type { SignInActivityVMResponse } from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

function when(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

type State =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: SignInActivityVMResponse };

/** Your recent sign-ins, from Supabase Auth (ADR-031 §4). */
export function SignInActivity({ orgId }: { orgId: string }) {
  const supabase = React.useMemo(() => createSupabaseBrowserClient(), []);
  const [state, setState] = React.useState<State>({ status: 'loading' });

  React.useEffect(() => {
    let live = true;
    createApiClient(supabase)
      .get<SignInActivityVMResponse>(
        `/audit/${encodeURIComponent(orgId)}/me/sign-ins`,
        undefined,
        { cache: 'no-store' },
      )
      .then((data) => live && setState({ status: 'ready', data }))
      .catch(() => live && setState({ status: 'error' }));
    return () => {
      live = false;
    };
  }, [orgId, supabase]);

  if (state.status === 'loading') return null;
  if (state.status === 'error')
    return <p className="text-sm text-muted-foreground">Could not load your sign-ins.</p>;
  if (!state.data.available) return null;

  return (
    <section className="flex flex-col gap-2" aria-label="Sign-ins">
      <h3 className="text-sm font-semibold">Sign-ins</h3>
      {state.data.events.length === 0 ? (
        <p className="text-sm text-muted-foreground">No recent sign-ins.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-md border">
          {state.data.events.map((event) => (
            <li key={event.id} className="flex flex-col gap-0.5 px-3 py-2 text-sm">
              <span className="font-medium">{event.summary}</span>
              <span className="text-xs text-muted-foreground">
                {when(event.occurredAt)}
                {event.ipAddress ? ` · ${event.ipAddress}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Don’t recognise one? Change your password and sign out everywhere.
      </p>
    </section>
  );
}
