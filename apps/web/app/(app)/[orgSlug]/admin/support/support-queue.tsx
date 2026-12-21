'use client';

import * as React from 'react';
import { ExternalLink, Loader2, Lock } from 'lucide-react';
import {
  SUPPORT_CATEGORY_DETAILS,
  SUPPORT_PRIORITY_LABELS,
  SUPPORT_QUEUE_VIEW_LABELS,
  SUPPORT_REQUEST_CATEGORIES,
  SUPPORT_REQUEST_PRIORITIES,
  SUPPORT_STATUS_LABELS,
  SUPPORT_NOTE_MAX_LENGTH,
  isSupportRequestOverdue,
  shownSupportQueueViews,
  type SupportQueueResponse,
  type SupportQueueView,
  type SupportRequestCategory,
  type SupportRequestDetailVM,
  type SupportRequestPriority,
  type SupportRequestVM,
  type SupportStaffVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Textarea } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminField } from '@iconicedu/web/components/admin/admin-form';
import { AdminEmptyState } from '@iconicedu/web/components/admin/admin-table-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import {
  ageOf,
  conversationHref,
  describeEvent,
  firstResponseOf,
} from './support-queue-format';

const SELECT_CLASS =
  'bg-input/30 border-input h-9 w-full min-w-0 rounded-4xl border px-3 text-base outline-none md:text-sm';

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function RequestRow({
  request,
  selected,
  onSelect,
}: {
  request: SupportRequestVM;
  selected: boolean;
  onSelect: () => void;
}) {
  const overdue = isSupportRequestOverdue(request);
  const firstResponse = firstResponseOf(request);
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'flex w-full flex-col gap-1 rounded-xl border px-4 py-3 text-left transition-colors hover:bg-muted/50',
          selected && 'border-action bg-muted/60',
        )}
      >
        <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {request.priority === 'urgent' || request.priority === 'high' ? (
            <Badge variant="destructive">
              {SUPPORT_PRIORITY_LABELS[request.priority]}
            </Badge>
          ) : null}
          <Badge variant="outline">{SUPPORT_STATUS_LABELS[request.status]}</Badge>
          <span className="inline-flex items-center gap-1">
            {request.category === 'confidential' ? <Lock className="size-3" /> : null}
            {SUPPORT_CATEGORY_DETAILS[request.category].label}
          </span>
          {overdue ? <Badge variant="destructive">No reply yet</Badge> : null}
        </span>
        <span className="line-clamp-2 text-sm font-medium">
          {request.snippet ?? 'No words, only files'}
        </span>
        <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>{request.requester.displayName}</span>
          <span>Asked {ageOf(request.createdAt)} ago</span>
          <span>
            {firstResponse ? `First reply in ${firstResponse}` : 'Not answered'}
          </span>
          <span>
            {request.assignee ? `With ${request.assignee.displayName}` : 'Unassigned'}
          </span>
        </span>
      </button>
    </li>
  );
}

function RequestDetail({
  orgSlug,
  detail,
  staff,
  meProfileId,
  busy,
  onChange,
  onNote,
  onFollow,
}: {
  orgSlug: string;
  detail: SupportRequestDetailVM;
  staff: SupportStaffVM[];
  meProfileId: string | null;
  busy: boolean;
  onChange: (changes: Record<string, unknown>) => void;
  onNote: (body: string) => Promise<boolean>;
  onFollow: (following: boolean) => void;
}) {
  const [note, setNote] = React.useState('');
  const confidential = detail.category === 'confidential';
  const assignable = staff.filter((person) => !confidential || person.confidential);
  const categories = SUPPORT_REQUEST_CATEGORIES.filter(
    (category) => category !== 'class_request' || detail.category === 'class_request',
  );
  return (
    <section
      aria-label="Support request"
      className="flex flex-col gap-5 rounded-2xl border p-5"
    >
      <header className="flex flex-col gap-2">
        <p className="text-base font-semibold">
          {detail.snippet ?? 'No words, only files'}
        </p>
        <p className="text-sm text-muted-foreground">
          Asked by {detail.requester.displayName} on {when(detail.createdAt)}
        </p>
        <a
          href={conversationHref(orgSlug, detail)}
          className="inline-flex items-center gap-1 text-sm font-medium text-action underline-offset-4 hover:underline"
        >
          Open the conversation <ExternalLink className="size-3.5" />
        </a>
        {confidential ? (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Lock className="size-3" /> Confidential: only people who handle confidential
            requests can see it.
          </p>
        ) : null}
      </header>

      <div className="grid gap-4 sm:grid-cols-2">
        <AdminField id="support-assignee" label="Owner">
          <select
            id="support-assignee"
            className={SELECT_CLASS}
            value={detail.assignee?.profileId ?? ''}
            disabled={busy}
            onChange={(event) =>
              onChange({ assigneeProfileId: event.target.value || null })
            }
          >
            <option value="">Unassigned</option>
            {assignable.map((person) => (
              <option key={person.profileId} value={person.profileId}>
                {person.displayName}
              </option>
            ))}
          </select>
        </AdminField>
        <AdminField id="support-category" label="Topic">
          <select
            id="support-category"
            className={SELECT_CLASS}
            value={detail.category}
            disabled={busy}
            onChange={(event) =>
              onChange({ category: event.target.value as SupportRequestCategory })
            }
          >
            {categories.map((category) => (
              <option key={category} value={category}>
                {SUPPORT_CATEGORY_DETAILS[category].label}
              </option>
            ))}
          </select>
        </AdminField>
        <AdminField id="support-priority" label="Priority">
          <select
            id="support-priority"
            className={SELECT_CLASS}
            value={detail.priority}
            disabled={busy}
            onChange={(event) =>
              onChange({ priority: event.target.value as SupportRequestPriority })
            }
          >
            {SUPPORT_REQUEST_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {SUPPORT_PRIORITY_LABELS[priority]}
              </option>
            ))}
          </select>
        </AdminField>
        <div className="flex flex-wrap items-end gap-2">
          {meProfileId && detail.assignee?.profileId !== meProfileId ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onChange({ assigneeProfileId: meProfileId })}
            >
              Take it
            </Button>
          ) : null}
          {detail.status === 'resolved' ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onChange({ status: 'open' })}
            >
              Reopen
            </Button>
          ) : (
            <Button
              type="button"
              disabled={busy}
              onClick={() => onChange({ status: 'resolved' })}
            >
              Resolve
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => onFollow(!detail.following)}
          >
            {detail.following ? 'Stop following' : 'Follow'}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Internal notes</h3>
        <p className="text-xs text-muted-foreground">Only staff see notes.</p>
        {detail.notes.length ? (
          <ul className="flex flex-col gap-2">
            {detail.notes.map((item) => (
              <li key={item.id} className="rounded-xl bg-muted/50 px-3 py-2 text-sm">
                <p className="whitespace-pre-wrap">{item.body}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {item.author?.displayName ?? 'Former member'} · {when(item.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
        <form
          className="flex flex-col gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            if (await onNote(note)) setNote('');
          }}
        >
          <label htmlFor="support-note" className="sr-only">
            Add a note
          </label>
          <Textarea
            id="support-note"
            value={note}
            maxLength={SUPPORT_NOTE_MAX_LENGTH}
            placeholder="What was done, or what the next person should know"
            onChange={(event) => setNote(event.target.value)}
          />
          <Button type="submit" variant="outline" disabled={busy || !note.trim()}>
            Add note
          </Button>
        </form>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">History</h3>
        <ol className="flex flex-col gap-1 text-sm text-muted-foreground">
          {detail.events.map((event) => (
            <li key={event.id}>
              {describeEvent(event)} · {when(event.createdAt)}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Unassigned, Mine, All open, Waiting and Resolved, with one request open beside them. */
export function SupportQueue({
  orgId,
  orgSlug,
  initialView = 'unassigned',
  meProfileId,
}: {
  orgId: string;
  orgSlug: string;
  initialView?: SupportQueueView;
  /** The reader's own profile, for "Take it". */
  meProfileId: string | null;
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [view, setView] = React.useState<SupportQueueView>(initialView);
  const [queue, setQueue] = React.useState<SupportQueueResponse | null>(null);
  const [staff, setStaff] = React.useState<SupportStaffVM[]>([]);
  const [detail, setDetail] = React.useState<SupportRequestDetailVM | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  const loadQueue = React.useCallback(
    async (next: SupportQueueView) => {
      const result = await api.get<SupportQueueResponse>('/support/requests', {
        orgId,
        view: next,
      });
      setQueue(result);
    },
    [api, orgId],
  );

  React.useEffect(() => {
    loadQueue(view).catch((failure) => setError(errorMessage(failure)));
  }, [loadQueue, view]);

  React.useEffect(() => {
    api
      .get<SupportStaffVM[]>('/support/staff', { orgId })
      .then(setStaff)
      .catch(() => setStaff([]));
  }, [api, orgId]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const open = (id: string) =>
    run(async () => {
      setDetail(
        await api.get<SupportRequestDetailVM>(
          `/support/requests/${encodeURIComponent(id)}`,
          {
            orgId,
          },
        ),
      );
    });

  const afterChange = async (next: SupportRequestDetailVM) => {
    setDetail(next);
    await loadQueue(view);
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Queues" className="flex flex-wrap gap-2">
        {shownSupportQueueViews(queue, view).map((key) => (
          <Button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            variant={view === key ? 'default' : 'outline'}
            onClick={() => {
              setView(key);
              setDetail(null);
            }}
          >
            {SUPPORT_QUEUE_VIEW_LABELS[key]}
            {queue ? (
              <span className="ml-1 text-xs opacity-80">{queue.counts[key]}</span>
            ) : null}
          </Button>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div>
          {!queue ? (
            <Loader2
              aria-label="Loading"
              className="size-5 animate-spin text-muted-foreground"
            />
          ) : queue.requests.length ? (
            <ul className="flex flex-col gap-2">
              {queue.requests.map((request) => (
                <RequestRow
                  key={request.id}
                  request={request}
                  selected={detail?.id === request.id}
                  onSelect={() => void open(request.id)}
                />
              ))}
            </ul>
          ) : (
            <AdminEmptyState
              title="Nothing here"
              description="Requests appear here as people ask in support."
            />
          )}
        </div>
        {detail ? (
          <RequestDetail
            key={detail.id}
            orgSlug={orgSlug}
            detail={detail}
            staff={staff}
            meProfileId={meProfileId}
            busy={busy}
            onChange={(changes) =>
              void run(async () =>
                afterChange(
                  await api.patch<SupportRequestDetailVM>(
                    `/support/requests/${encodeURIComponent(detail.id)}`,
                    { orgId, ...changes },
                  ),
                ),
              )
            }
            onNote={async (body) => {
              let saved = false;
              await run(async () => {
                await afterChange(
                  await api.post<SupportRequestDetailVM>(
                    `/support/requests/${encodeURIComponent(detail.id)}/notes`,
                    { orgId, body },
                  ),
                );
                saved = true;
              });
              return saved;
            }}
            onFollow={(following) =>
              void run(async () =>
                afterChange(
                  await api.post<SupportRequestDetailVM>(
                    `/support/requests/${encodeURIComponent(detail.id)}/follow`,
                    { orgId, following },
                  ),
                ),
              )
            }
          />
        ) : null}
      </div>
    </div>
  );
}
