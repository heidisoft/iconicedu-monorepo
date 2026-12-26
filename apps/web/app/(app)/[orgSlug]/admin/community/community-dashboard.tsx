'use client';

import * as React from 'react';
import {
  HELD_POST_RESPONSE_MAX_LENGTH,
  POST_HOLD_REASON_LABELS,
  type CommunityMeasuresVM,
  type CommunityOverviewResponse,
  type HeldPostDecision,
  type HeldPostVM,
  type PublicationConsent,
  type PublicationCreatePayload,
  type PublicationDraftVM,
  type PublicationVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Label,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from '@iconicedu/ui-web';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import {
  AdminQueueSkeleton,
  AdminQueueTabs,
} from '@iconicedu/web/components/admin/admin-queue';
import {
  AdminEmptyState,
  AdminTableCard,
} from '@iconicedu/web/components/admin/admin-table-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { PublishEditor } from './publish-editor';

type Tab = 'waiting' | 'pages' | 'measures';
const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'waiting', label: 'Waiting posts' },
  { key: 'pages', label: 'Public pages' },
  { key: 'measures', label: 'How it’s going' },
];
const CONSENT_LABELS: Record<PublicationConsent, string> = {
  pending: 'not answered yet',
  agreed: 'agreed',
  declined: 'said no',
  withdrawn: 'changed their mind',
};

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** "3 h 20 min", from whole minutes. */
export function durationWords(minutes: number | null): string {
  if (minutes === null) return 'No posts yet';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

function HeldPost({
  post,
  busy,
  onDecide,
}: {
  post: HeldPostVM;
  busy: boolean;
  onDecide: (decision: HeldPostDecision) => void;
}) {
  const [response, setResponse] = React.useState<string | null>(null);
  const id = `held-response-${post.id}`;
  return (
    <li
      className="flex flex-col gap-3 px-6 py-5"
      aria-label={`Post by ${post.authorName}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {post.reasons.map((reason) => (
          <Badge key={reason} variant="outline">
            {POST_HOLD_REASON_LABELS[reason]}
          </Badge>
        ))}
        <span>
          {post.authorName} in {post.channelTopic} · {when(post.createdAt)}
        </span>
      </div>
      {post.isReply ? (
        <p className="border-l-2 pl-3 text-xs text-muted-foreground">
          Replying to: {post.replyingTo ?? 'a message that is gone'}
        </p>
      ) : null}
      <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
        {post.content}
      </p>
      {response === null ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy}
            onClick={() => onDecide({ decision: 'approve' })}
          >
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setResponse('')}
          >
            Send back
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Label htmlFor={id}>Tell {post.authorName} why</Label>
          <Textarea
            id={id}
            rows={2}
            value={response}
            maxLength={HELD_POST_RESPONSE_MAX_LENGTH}
            placeholder="Please leave out the phone number and post it again."
            onChange={(event) => setResponse(event.target.value)}
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy || !response.trim()}
              onClick={() => onDecide({ decision: 'return', response: response.trim() })}
            >
              Send back
            </Button>
            <Button size="sm" variant="outline" onClick={() => setResponse(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

function Pages({
  items,
  busy,
  onWithdraw,
}: {
  items: PublicationVM[];
  busy: boolean;
  onWithdraw: (id: string) => void;
}) {
  if (!items.length) {
    return (
      <AdminEmptyState
        className="m-6"
        title="No public pages yet"
        description="Open a question in a community channel and choose Publish as a page from its menu."
      />
    );
  }
  return (
    <ul className="divide-y divide-border/60">
      {items.map((page) => (
        <li
          key={page.id}
          aria-label={page.title}
          className="flex flex-wrap items-start justify-between gap-3 px-6 py-4 hover:bg-muted/30"
        >
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {page.title}
              <Badge variant={page.isLive ? 'default' : 'outline'}>
                {page.status === 'withdrawn'
                  ? 'Taken down'
                  : page.isLive
                    ? 'Public'
                    : 'Not public'}
              </Badge>
            </p>
            <p className="text-xs text-muted-foreground">
              {page.channelTopic} · {when(page.createdAt)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {page.items
                .map(
                  ({ authorName, consent }) =>
                    `${authorName}: ${CONSENT_LABELS[consent]}`,
                )
                .join(' · ')}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {page.isLive ? (
              <a
                href={`/community/${page.slug}`}
                className="text-sm font-medium text-action underline-offset-4 hover:underline"
              >
                See the page
              </a>
            ) : null}
            {page.status === 'published' ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                aria-label={`Take down ${page.title}`}
                onClick={() => onWithdraw(page.id)}
              >
                Take down
              </Button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Measures({ items }: { items: CommunityMeasuresVM[] }) {
  if (!items.length) {
    return (
      <AdminEmptyState
        className="m-6"
        title="No community channels yet"
        description="Make one under Channels, with Community as its type."
      />
    );
  }
  const showSafety = items.some((item) => item.childSafetyReports !== null);
  return (
    <div className="flex flex-col">
      <div className="overflow-x-auto">
        <Table className={ADMIN_TABLE_CLASS} aria-label="Community measures">
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead>Topic</TableHead>
              <TableHead>Members</TableHead>
              <TableHead>Questions</TableHead>
              <TableHead>Answered in a day</TableHead>
              <TableHead>Posts checked</TableHead>
              <TableHead>Usual wait</TableHead>
              <TableHead>Reports</TableHead>
              {showSafety ? <TableHead>Child-safety reports</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.channelId}>
                <TableCell className="font-medium">{item.topic}</TableCell>
                <TableCell>{item.members}</TableCell>
                <TableCell>{item.questions}</TableCell>
                <TableCell>
                  {item.dueQuestions
                    ? `${item.answeredInADay} of ${item.dueQuestions}`
                    : 'Too early'}
                </TableCell>
                <TableCell>
                  {item.held}
                  {item.waiting ? ` (${item.waiting} waiting)` : ''}
                </TableCell>
                <TableCell>{durationWords(item.medianMinutesToDecide)}</TableCell>
                <TableCell>{item.reports}</TableCell>
                {showSafety ? (
                  <TableCell>{item.childSafetyReports ?? 0}</TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="border-t border-border/60 px-6 py-3 text-xs text-muted-foreground">
        The last 8 weeks. “Answered in a day” counts questions at least a day old that
        someone else replied to within a day. “Usual wait” is the middle time a post
        waited for a moderator.
      </p>
    </div>
  );
}

/** Everything people with “Moderate community” do, outside the channels themselves. */
export function CommunityDashboard({
  orgId,
  initialPublishId = null,
}: {
  orgId: string;
  /** The question a moderator chose to publish, from a message's menu. */
  initialPublishId?: string | null;
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [tab, setTab] = React.useState<Tab>(initialPublishId ? 'pages' : 'waiting');
  const [overview, setOverview] = React.useState<CommunityOverviewResponse | null>(null);
  const [draft, setDraft] = React.useState<PublicationDraftVM | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  const load = React.useCallback(
    async () =>
      setOverview(
        await api.get<CommunityOverviewResponse>('/community/admin', { orgId }),
      ),
    [api, orgId],
  );
  React.useEffect(() => {
    load().catch((failure) => setError(errorMessage(failure)));
  }, [load]);
  React.useEffect(() => {
    if (!initialPublishId) return;
    api
      .get<PublicationDraftVM>(
        `/community/admin/threads/${encodeURIComponent(initialPublishId)}`,
        { orgId },
      )
      .then(setDraft)
      .catch((failure) => setError(errorMessage(failure)));
  }, [api, initialPublishId, orgId]);

  /** Each answers with how things are now; a refusal is often someone deciding first. */
  const run = async (path: string, body: object, done?: () => void) => {
    setBusy(true);
    setError('');
    try {
      setOverview(await api.post<CommunityOverviewResponse>(path, { orgId, ...body }));
      done?.();
    } catch (failure) {
      setError(errorMessage(failure));
      await load().catch(() => undefined);
    }
    setBusy(false);
  };

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
      {tab === 'pages' && draft ? (
        <PublishEditor
          key={draft.rootMessageId}
          orgId={orgId}
          draft={draft}
          busy={busy}
          onCancel={() => setDraft(null)}
          onPublish={(payload: PublicationCreatePayload) =>
            void run('/community/admin/publications', payload, () => setDraft(null))
          }
        />
      ) : null}
      <AdminTableCard
        loading={busy}
        toolbar={
          <AdminQueueTabs
            label="Community"
            tabs={TABS.map(({ key, label }) => ({
              id: key,
              label,
              count:
                key === 'waiting' && overview ? overview.heldPosts.length : undefined,
            }))}
            active={tab}
            onSelect={(key) => {
              setTab(key);
              setError('');
            }}
          />
        }
      >
        {!overview ? (
          error ? null : (
            <AdminQueueSkeleton rows={3} />
          )
        ) : tab === 'waiting' ? (
          overview.heldPosts.length ? (
            <ul className="divide-y divide-border/60">
              {overview.heldPosts.map((post) => (
                <HeldPost
                  key={post.id}
                  post={post}
                  busy={busy}
                  onDecide={(decision) =>
                    void run(
                      `/community/admin/held-posts/${encodeURIComponent(post.id)}`,
                      decision,
                    )
                  }
                />
              ))}
            </ul>
          ) : (
            <AdminEmptyState
              className="m-6"
              title="Nothing is waiting"
              description="People’s first posts, and posts with links or contact details, wait here."
            />
          )
        ) : tab === 'pages' ? (
          <Pages
            items={overview.publications}
            busy={busy}
            onWithdraw={(id) =>
              void run(
                `/community/admin/publications/${encodeURIComponent(id)}/withdraw`,
                {},
              )
            }
          />
        ) : (
          <Measures items={overview.measures} />
        )}
      </AdminTableCard>
      {overview ? (
        <p className="text-xs text-muted-foreground">
          {overview.moderators.length
            ? `Moderators: ${overview.moderators.join(', ')}. `
            : ''}
          Anyone whose role has “Moderate community” is one. Change it in Roles &amp;
          permissions.
        </p>
      ) : null}
    </div>
  );
}
