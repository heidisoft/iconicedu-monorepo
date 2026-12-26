'use client';

import * as React from 'react';
import {
  ExternalLink,
  History,
  Info,
  MessageSquareText,
  NotebookPen,
} from 'lucide-react';
import {
  SUPPORT_CATEGORY_DETAILS,
  SUPPORT_NOTE_MAX_LENGTH,
  SUPPORT_PRIORITY_LABELS,
  SUPPORT_REQUEST_CATEGORIES,
  SUPPORT_REQUEST_PRIORITIES,
  isSupportRequestOverdue,
  type SupportRequestCategory,
  type SupportRequestDetailVM,
  type SupportRequestPriority,
  type SupportStaffVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Skeleton, Tabs, TabsContent, Textarea } from '@iconicedu/ui-web';
import {
  ADMIN_EDITOR_FIELD_GRID,
  ADMIN_EDITOR_TAB_CONTENT_CLASS,
  AdminEditorCard,
  AdminEditorTabList,
  useAdminEditorTab,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  AdminField,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminPageHeading } from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminTimeline } from '@iconicedu/web/components/admin/admin-queue';
import { AdminEmptyState } from '@iconicedu/web/components/admin/admin-table-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import {
  ConfidentialBadge,
  SupportPriorityBadge,
  SupportStatusBadge,
} from './support-badges';
import {
  ageOf,
  conversationHref,
  describeEvent,
  firstResponseOf,
} from './support-queue-format';

const TAB_IDS = ['request', 'notes', 'history'] as const;
type TabId = (typeof TAB_IDS)[number];

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

/** The heading's title: the question's first line, kept short. */
function titleOf(detail: SupportRequestDetailVM) {
  const first = detail.snippet?.split('\n')[0]?.trim();
  if (!first) return 'Support request';
  return first.length > 90 ? `${first.slice(0, 90)}…` : first;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

/**
 * One support request opened from the queue, laid out like the other admin
 * editors: a heading with its actions, then Request, Notes and History tabs.
 * Every change saves at once, as in the queue.
 */
export function SupportRequestEditor({
  orgId,
  orgSlug,
  requestId,
  meProfileId,
  back,
}: {
  orgId: string;
  orgSlug: string;
  requestId: string;
  /** The reader's own profile, for "Take it". */
  meProfileId: string | null;
  /** The queue view it was opened from. */
  back: { href: string; label: string };
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [detail, setDetail] = React.useState<SupportRequestDetailVM | null>(null);
  const [staff, setStaff] = React.useState<SupportStaffVM[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [note, setNote] = React.useState('');
  const [tab, setTab] = useAdminEditorTab<TabId>(TAB_IDS, 'request');
  const path = `/support/requests/${encodeURIComponent(requestId)}`;

  React.useEffect(() => {
    api
      .get<SupportRequestDetailVM>(path, { orgId })
      .then(setDetail)
      .catch((failure) => setError(errorMessage(failure)));
  }, [api, orgId, path]);

  // Only those who may answer this request (ADR-037): its team when kept to the team. Asked
  // again when its topic changes, since that can change who may answer it.
  const category = detail?.category;
  const openToYou = detail?.openToYou ?? true;
  React.useEffect(() => {
    if (!category || !openToYou) return;
    api
      .get<SupportStaffVM[]>('/support/staff', { orgId, requestId })
      .then(setStaff)
      .catch(() => setStaff([]));
  }, [api, orgId, requestId, category, openToYou]);

  const run = async (work: () => Promise<SupportRequestDetailVM>) => {
    setBusy(true);
    setError('');
    try {
      setDetail(await work());
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const change = (changes: Record<string, unknown>) =>
    void run(() => api.patch<SupportRequestDetailVM>(path, { orgId, ...changes }));

  const alert = error ? (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
    >
      {error}
    </p>
  ) : null;

  if (!detail) {
    return (
      <>
        <AdminPageHeading back={back} title="Support request" />
        {alert ?? (
          <div role="status" aria-label="Loading" className="flex flex-col gap-4">
            <Skeleton className="h-10 w-full max-w-xl rounded-lg" />
            <Skeleton className="h-48 w-full rounded-2xl" />
          </div>
        )}
      </>
    );
  }

  // Moved to a topic kept to a team the reader is not on: shown this once, nothing to change.
  const locked = busy || !detail.openToYou;
  const confidential = detail.category === 'confidential';
  const assignable = staff.filter((person) => !confidential || person.confidential);
  const categories = SUPPORT_REQUEST_CATEGORIES.filter(
    (category) => category !== 'class_request' || detail.category === 'class_request',
  );
  const firstResponse = firstResponseOf(detail);

  return (
    <>
      <AdminPageHeading
        back={back}
        title={titleOf(detail)}
        badges={
          <>
            <SupportStatusBadge status={detail.status} />
            <SupportPriorityBadge priority={detail.priority} />
            {isSupportRequestOverdue(detail) ? (
              <Badge variant="destructive">No reply yet</Badge>
            ) : null}
            {confidential ? <ConfidentialBadge /> : null}
          </>
        }
        description={`Asked by ${detail.requester.displayName} on ${when(detail.createdAt)}`}
        actions={
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={locked}
              onClick={() =>
                void run(() =>
                  api.post<SupportRequestDetailVM>(`${path}/follow`, {
                    orgId,
                    following: !detail.following,
                  }),
                )
              }
            >
              {detail.following ? 'Stop following' : 'Follow'}
            </Button>
            {meProfileId && detail.assignee?.profileId !== meProfileId ? (
              <Button
                type="button"
                variant="outline"
                disabled={locked}
                onClick={() => change({ assigneeProfileId: meProfileId })}
              >
                Take it
              </Button>
            ) : null}
            {detail.status === 'resolved' ? (
              <Button
                type="button"
                variant="outline"
                disabled={locked}
                onClick={() => change({ status: 'open' })}
              >
                Reopen
              </Button>
            ) : (
              <Button
                type="button"
                disabled={locked}
                onClick={() => change({ status: 'resolved' })}
              >
                Resolve
              </Button>
            )}
          </>
        }
      />
      {alert}
      {detail.openToYou ? null : (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm"
        >
          {`${SUPPORT_CATEGORY_DETAILS[detail.category].label} requests are kept to their team, and you are not on it, so this one is theirs now. You won't be able to open it again.`}{' '}
          <a className="font-medium underline underline-offset-2" href={back.href}>
            Back to the queue
          </a>
        </p>
      )}

      <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-4">
        <AdminEditorTabList
          label="Request sections"
          groups={[
            [
              { id: 'request', label: 'Request', icon: Info },
              { id: 'notes', label: `Notes (${detail.notes.length})`, icon: NotebookPen },
              { id: 'history', label: 'History', icon: History },
            ],
          ]}
        />

        <TabsContent value="request" className={ADMIN_EDITOR_TAB_CONTENT_CLASS}>
          <AdminEditorCard
            title="The question"
            description="The start of what they asked. Reply in the conversation, where they will see it."
            actions={
              <Button asChild size="sm" variant="outline">
                <a href={conversationHref(orgSlug, detail)}>
                  <MessageSquareText aria-hidden className="size-3.5" />
                  Open the conversation
                  <ExternalLink aria-hidden className="size-3" />
                </a>
              </Button>
            }
          >
            <p className="rounded-lg bg-muted/40 px-4 py-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
              {detail.snippet ?? 'No words, only files'}
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Fact label="Asked by">{detail.requester.displayName}</Fact>
              <Fact label="Waiting">{ageOf(detail.createdAt)}</Fact>
              <Fact label="First reply">
                {firstResponse ? `After ${firstResponse}` : 'Not yet'}
              </Fact>
              <Fact label="Followers">
                {detail.followers.length
                  ? detail.followers.map((person) => person.displayName).join(', ')
                  : 'Nobody'}
              </Fact>
            </dl>
            {confidential ? (
              <p className="mt-4 text-xs text-muted-foreground">
                Confidential: only people who handle confidential requests can see it.
              </p>
            ) : null}
          </AdminEditorCard>

          <AdminEditorCard
            title="Handling"
            description="Changes save as soon as you make them."
            bodyClassName={`${ADMIN_EDITOR_FIELD_GRID} lg:grid-cols-3`}
          >
            <AdminField id="support-assignee" label="Owner">
              <AdminNativeSelect
                id="support-assignee"
                value={detail.assignee?.profileId ?? ''}
                disabled={locked}
                onChange={(event) =>
                  change({ assigneeProfileId: event.target.value || null })
                }
              >
                <option value="">Unassigned</option>
                {assignable.map((person) => (
                  <option key={person.profileId} value={person.profileId}>
                    {person.displayName}
                  </option>
                ))}
              </AdminNativeSelect>
            </AdminField>
            <AdminField id="support-category" label="Topic">
              <AdminNativeSelect
                id="support-category"
                value={detail.category}
                disabled={locked}
                onChange={(event) =>
                  change({ category: event.target.value as SupportRequestCategory })
                }
              >
                {categories.map((category) => (
                  <option key={category} value={category}>
                    {SUPPORT_CATEGORY_DETAILS[category].label}
                  </option>
                ))}
              </AdminNativeSelect>
            </AdminField>
            <AdminField id="support-priority" label="Priority">
              <AdminNativeSelect
                id="support-priority"
                value={detail.priority}
                disabled={locked}
                onChange={(event) =>
                  change({ priority: event.target.value as SupportRequestPriority })
                }
              >
                {SUPPORT_REQUEST_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {SUPPORT_PRIORITY_LABELS[priority]}
                  </option>
                ))}
              </AdminNativeSelect>
            </AdminField>
          </AdminEditorCard>
        </TabsContent>

        <TabsContent value="notes" className={ADMIN_EDITOR_TAB_CONTENT_CLASS}>
          <AdminEditorCard
            title="Internal notes"
            description="Only staff see notes; the requester never does."
          >
            {detail.notes.length ? (
              <ul className="mb-4 flex flex-col gap-2">
                {detail.notes.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 text-sm"
                  >
                    <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {item.body}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {item.author?.displayName ?? 'Former member'} ·{' '}
                      {when(item.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : null}
            <form
              className="flex flex-col gap-2"
              onSubmit={async (event) => {
                event.preventDefault();
                const saved = await run(() =>
                  api.post<SupportRequestDetailVM>(`${path}/notes`, {
                    orgId,
                    body: note,
                  }),
                );
                if (saved) setNote('');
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
                disabled={!detail.openToYou}
                onChange={(event) => setNote(event.target.value)}
              />
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={locked || !note.trim()}>
                  Add note
                </Button>
              </div>
            </form>
          </AdminEditorCard>
        </TabsContent>

        <TabsContent value="history" className={ADMIN_EDITOR_TAB_CONTENT_CLASS}>
          <AdminEditorCard title="History" description="Everything that happened to it.">
            {detail.events.length ? (
              <AdminTimeline
                items={detail.events.map((event) => ({
                  id: event.id,
                  text: describeEvent(event),
                  when: when(event.createdAt),
                }))}
              />
            ) : (
              <AdminEmptyState title="Nothing recorded yet" />
            )}
          </AdminEditorCard>
        </TabsContent>
      </Tabs>
    </>
  );
}
