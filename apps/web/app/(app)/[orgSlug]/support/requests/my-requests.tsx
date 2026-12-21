'use client';

import * as React from 'react';
import Link from 'next/link';
import { Loader2, Lock } from 'lucide-react';
import {
  SUPPORT_CATEGORY_DETAILS,
  SUPPORT_REQUESTER_CATEGORIES,
  SUPPORT_STATUS_REQUESTER_LABELS,
  type MySupportRequestVM,
  type SupportRequestCategory,
} from '@iconicedu/shared-types';
import { Badge, Button } from '@iconicedu/ui-web';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { conversationHref } from '@iconicedu/web/app/(app)/[orgSlug]/admin/support/support-queue-format';

const SELECT_CLASS =
  'bg-input/30 border-input h-9 min-w-0 rounded-4xl border px-3 text-base outline-none md:text-sm';

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

function when(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

/** Each request with its status, its topic, and "Still need help" once resolved. */
export function MyRequests({
  orgId,
  orgSlug,
  profileId,
}: {
  orgId: string;
  orgSlug: string;
  profileId: string;
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [requests, setRequests] = React.useState<MySupportRequestVM[] | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    api
      .get<MySupportRequestVM[]>('/support/my-requests', { orgId, profileId })
      .then(setRequests)
      .catch((failure) => setError(errorMessage(failure)));
  }, [api, orgId, profileId]);

  const act = async (id: string, work: () => Promise<MySupportRequestVM[]>) => {
    setBusyId(id);
    setError('');
    try {
      setRequests(await work());
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusyId(null);
    }
  };
  const path = (id: string) => `/support/my-requests/${encodeURIComponent(id)}`;

  if (!requests) {
    return error ? (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    ) : (
      <Loader2
        aria-label="Loading"
        className="size-5 animate-spin text-muted-foreground"
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {requests.length ? (
        <ul className="flex flex-col gap-3">
          {requests.map((request) => {
            const busy = busyId === request.id;
            return (
              <li key={request.id} className="flex flex-col gap-2 rounded-2xl border p-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant={request.status === 'waiting' ? 'default' : 'outline'}>
                    {SUPPORT_STATUS_REQUESTER_LABELS[request.status]}
                  </Badge>
                  <span>Asked {when(request.createdAt)}</span>
                  {request.category === 'confidential' ? (
                    <span className="inline-flex items-center gap-1">
                      <Lock className="size-3" /> Confidential
                    </span>
                  ) : null}
                </div>
                <p className="line-clamp-2 text-sm font-medium">
                  {request.snippet ?? 'Your question'}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={conversationHref(orgSlug, request)}
                    className="text-sm font-medium text-action underline-offset-4 hover:underline"
                  >
                    Open
                  </Link>
                  {request.category !== 'class_request' ? (
                    <>
                      <label htmlFor={`topic-${request.id}`} className="sr-only">
                        Topic
                      </label>
                      <select
                        id={`topic-${request.id}`}
                        className={SELECT_CLASS}
                        value={request.category}
                        disabled={busy}
                        onChange={(event) => {
                          const category = event.target.value as SupportRequestCategory;
                          void act(request.id, () =>
                            api.patch(path(request.id), { orgId, profileId, category }),
                          );
                        }}
                      >
                        {SUPPORT_REQUESTER_CATEGORIES.map((category) => (
                          <option key={category} value={category}>
                            {SUPPORT_CATEGORY_DETAILS[category].label}
                          </option>
                        ))}
                      </select>
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">Class request</span>
                  )}
                  {request.status === 'resolved' ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void act(request.id, () =>
                          api.post(`${path(request.id)}/reopen`, { orgId, profileId }),
                        )
                      }
                    >
                      Still need help
                    </Button>
                  ) : null}
                </div>
                {request.category === 'confidential' ? (
                  <p className="text-xs text-muted-foreground">
                    {SUPPORT_CATEGORY_DETAILS.confidential.description}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          You haven’t asked support anything yet.
        </p>
      )}
      <Link
        href={`/${orgSlug}/support`}
        className="text-sm font-medium text-action underline-offset-4 hover:underline"
      >
        Ask support a new question
      </Link>
    </div>
  );
}
