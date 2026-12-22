'use client';

import * as React from 'react';
import Link from 'next/link';
import { Lock, MessageSquarePlus } from 'lucide-react';
import {
  SUPPORT_CATEGORY_DETAILS,
  SUPPORT_REQUESTER_CATEGORIES,
  SUPPORT_STATUS_REQUESTER_LABELS,
  type MySupportRequestVM,
  type SupportRequestCategory,
} from '@iconicedu/shared-types';
import { Badge, Button, Skeleton } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminNativeSelect } from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { conversationHref } from '@iconicedu/web/app/(app)/[orgSlug]/admin/support/support-queue-format';

/** Waiting is on the parent, so it stands out; resolved reads as done. */
const STATUS_TONE: Record<MySupportRequestVM['status'], string> = {
  new: 'border-info/30 bg-info/10 text-info',
  open: 'border-info/30 bg-info/10 text-info',
  waiting: 'border-warning/30 bg-warning/10 text-warning',
  resolved: 'border-success/30 bg-success/10 text-success',
};

const ALERT_CLASS =
  'rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive';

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

  const newQuestion = (
    <Button asChild size="sm">
      <Link href={`/${orgSlug}/support`}>
        <MessageSquarePlus aria-hidden className="size-4" />
        Ask support a new question
      </Link>
    </Button>
  );

  return (
    <section
      aria-label="Your questions"
      className="overflow-hidden rounded-xl border bg-card"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/30 px-6 py-4">
        <h2 className="text-sm font-semibold">
          Your questions{requests ? ` (${requests.length})` : ''}
        </h2>
        {newQuestion}
      </header>
      {error ? (
        <p role="alert" className={cn(ALERT_CLASS, 'm-4')}>
          {error}
        </p>
      ) : null}
      {!requests ? (
        error ? null : (
          <div role="status" aria-label="Loading" className="divide-y divide-border/60">
            {[0, 1, 2].map((index) => (
              <div key={index} className="flex flex-col gap-2 px-6 py-4">
                <Skeleton className="h-5 w-24 rounded-full" />
                <Skeleton className="h-4 w-2/3 rounded-md" />
              </div>
            ))}
          </div>
        )
      ) : requests.length ? (
        <ul className="divide-y divide-border/60">
          {requests.map((request) => {
            const busy = busyId === request.id;
            return (
              <li key={request.id} className="flex flex-col gap-2.5 px-6 py-4">
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <Badge variant="outline" className={STATUS_TONE[request.status]}>
                    {SUPPORT_STATUS_REQUESTER_LABELS[request.status]}
                  </Badge>
                  {request.category === 'confidential' ? (
                    <Badge variant="outline" className="gap-1">
                      <Lock aria-hidden className="size-3" /> Confidential
                    </Badge>
                  ) : null}
                  <span className="ml-auto">Asked {when(request.createdAt)}</span>
                </div>
                <p className="line-clamp-2 text-sm font-medium">
                  {request.snippet ?? 'Your question'}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild size="sm" variant="outline">
                    <Link href={conversationHref(orgSlug, request)}>Open</Link>
                  </Button>
                  {request.status === 'resolved' ? (
                    <Button
                      type="button"
                      size="sm"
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
                  {request.category !== 'class_request' ? (
                    <div className="ml-auto flex items-center gap-2">
                      <label
                        htmlFor={`topic-${request.id}`}
                        className="text-xs text-muted-foreground"
                      >
                        Topic
                      </label>
                      <AdminNativeSelect
                        id={`topic-${request.id}`}
                        className="w-auto"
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
                      </AdminNativeSelect>
                    </div>
                  ) : (
                    <span className="ml-auto text-xs text-muted-foreground">
                      Class request
                    </span>
                  )}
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
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">
          You haven’t asked support anything yet.
        </p>
      )}
    </section>
  );
}
