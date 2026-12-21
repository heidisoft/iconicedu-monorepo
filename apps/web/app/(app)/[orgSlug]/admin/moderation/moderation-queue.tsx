'use client';

import * as React from 'react';
import { Loader2, Lock, Paperclip } from 'lucide-react';
import {
  MESSAGE_REPORT_OUTCOME_LABELS,
  MESSAGE_REPORT_REASON_DETAILS,
  POSTING_PAUSE_OPTIONS,
  type MemberRestrictionVM,
  type MessageReportAction,
  type MessageReportDetailVM,
  type MessageReportEventVM,
  type MessageReportVM,
  type ModerationQueueResponse,
  type ModerationView,
} from '@iconicedu/shared-types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminEmptyState } from '@iconicedu/web/components/admin/admin-table-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Tab = ModerationView | 'restrictions';
const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'open', label: 'Open' },
  { key: 'closed', label: 'Closed' },
  { key: 'restrictions', label: 'Paused and suspended' },
];
const SELECT_CLASS =
  'bg-input/30 border-input h-9 min-w-0 rounded-4xl border px-3 text-base outline-none md:text-sm';

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

/** One line of a report's history. */
export function describeReportEvent(event: MessageReportEventVM): string {
  const who = event.actorName ?? 'Someone';
  switch (event.kind) {
    case 'reported':
      return `${who} reported it`;
    case 'message_removed':
      return `${who} removed the message`;
    case 'posting_paused': {
      const length = POSTING_PAUSE_OPTIONS.find(
        ({ hours }) => hours === event.details.hours,
      );
      return `${who} paused their posting${length ? ` for ${length.label}` : ''}`;
    }
    case 'account_suspended':
      return `${who} suspended their account`;
    case 'closed':
      return event.details.outcome === 'actioned'
        ? `${who} closed it`
        : `${who} closed it without action`;
  }
}

function ReportRow({
  report,
  selected,
  onSelect,
}: {
  report: MessageReportVM;
  selected: boolean;
  onSelect: () => void;
}) {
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
          <Badge variant={report.reason === 'child_safety' ? 'destructive' : 'outline'}>
            {MESSAGE_REPORT_REASON_DETAILS[report.reason].label}
          </Badge>
          {report.isConfidential ? (
            <span className="inline-flex items-center gap-1">
              <Lock className="size-3" /> Confidential
            </span>
          ) : null}
          {report.otherReports ? (
            <span>
              {report.otherReports} more{' '}
              {report.otherReports === 1 ? 'report' : 'reports'}
            </span>
          ) : null}
          {report.outcome ? (
            <span>{MESSAGE_REPORT_OUTCOME_LABELS[report.outcome]}</span>
          ) : null}
        </span>
        <span className="line-clamp-2 text-sm font-medium">
          {report.snippet ?? 'No words to show'}
        </span>
        <span className="text-xs text-muted-foreground">
          By {report.subject.displayName}
          {report.conversation ? ` in ${report.conversation.label}` : ''} · reported{' '}
          {when(report.createdAt)}
        </span>
      </button>
    </li>
  );
}

function ReportDetail({
  detail,
  busy,
  onAct,
}: {
  detail: MessageReportDetailVM;
  busy: boolean;
  onAct: (action: MessageReportAction) => void;
}) {
  const [hours, setHours] = React.useState<number>(24);
  const [confirming, setConfirming] = React.useState<'remove' | 'suspend' | null>(null);
  const name = detail.subject.displayName;
  const acted = detail.events.some(
    (event) => event.kind !== 'reported' && event.kind !== 'closed',
  );
  return (
    <section aria-label="Report" className="flex flex-col gap-5 rounded-2xl border p-5">
      <header className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">
          {MESSAGE_REPORT_REASON_DETAILS[detail.reason].label}
        </h2>
        <p className="text-sm text-muted-foreground">
          {detail.reporter.displayName} reported a message by {name}
          {detail.conversation ? ` in ${detail.conversation.label}` : ''} on{' '}
          {when(detail.createdAt)}. {name} isn’t told who reported it.
        </p>
        {detail.note ? (
          <blockquote className="mt-2 whitespace-pre-wrap rounded-xl bg-muted/50 px-3 py-2 text-sm">
            {detail.note}
          </blockquote>
        ) : null}
      </header>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">What was said</h3>
        <p className="text-xs text-muted-foreground">
          {detail.isErased
            ? 'The copy was erased when the retention period ended.'
            : 'A copy from the moment it was reported. Editing or deleting the message doesn’t change it.'}
        </p>
        <ul className="flex flex-col gap-2">
          {detail.messages.map((message) => (
            <li
              key={message.id}
              aria-current={message.isReported ? 'true' : undefined}
              className={cn(
                'rounded-xl px-3 py-2 text-sm',
                message.isReported
                  ? 'border border-destructive/50 bg-destructive/5'
                  : 'bg-muted/40 text-muted-foreground',
              )}
            >
              <p className="text-xs">
                <span className="font-semibold">{message.senderName}</span> ·{' '}
                {when(message.createdAt)}
                {message.isReported ? ' · Reported' : ''}
              </p>
              {message.text ? (
                <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {message.text}
                </p>
              ) : null}
              {message.attachments.map((file, index) => (
                <p key={index} className="mt-1 flex items-center gap-1 text-xs">
                  <Paperclip className="size-3" />
                  {file.url ? (
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-4"
                    >
                      {file.name}
                    </a>
                  ) : (
                    `${file.name} (no longer available)`
                  )}
                </p>
              ))}
            </li>
          ))}
        </ul>
      </div>

      {detail.status === 'open' ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">What to do</h3>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy || detail.isMessageDeleted}
              onClick={() => setConfirming('remove')}
            >
              {detail.isMessageDeleted ? 'Message deleted' : 'Remove message'}
            </Button>
            {detail.canSuspend ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirming('suspend')}
              >
                Suspend {name}
              </Button>
            ) : null}
          </div>
          {detail.canPause ? (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="pause-length" className="text-sm">
                Stop {name} posting for
              </label>
              <select
                id="pause-length"
                className={SELECT_CLASS}
                value={hours}
                disabled={busy}
                onChange={(event) => setHours(Number(event.target.value))}
              >
                {POSTING_PAUSE_OPTIONS.map((option) => (
                  <option key={option.hours} value={option.hours}>
                    {option.label}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => onAct({ action: 'pause', hours })}
              >
                Pause posting
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Only an owner can pause or suspend a member of staff.
            </p>
          )}
          <Button
            type="button"
            className="self-start"
            disabled={busy}
            onClick={() => onAct({ action: 'close' })}
          >
            {acted ? 'Close report' : 'Close without action'}
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">History</h3>
        <ol className="flex flex-col gap-1 text-sm text-muted-foreground">
          {detail.events.map((event) => (
            <li key={event.id}>
              {describeReportEvent(event)} · {when(event.createdAt)}
            </li>
          ))}
        </ol>
      </div>

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming === 'suspend' ? `Suspend ${name}?` : 'Remove this message?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming === 'suspend'
                ? `${name} can’t sign in, read or write anything here, or join lessons, until someone restores the account.`
                : 'Everyone in the conversation will see that it was deleted. This report keeps its copy.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirming) onAct({ action: confirming });
                setConfirming(null);
              }}
            >
              {confirming === 'suspend' ? 'Suspend' : 'Remove'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function Restrictions({
  items,
  busy,
  onLift,
}: {
  items: MemberRestrictionVM[];
  busy: boolean;
  onLift: (item: MemberRestrictionVM) => void;
}) {
  if (!items.length) {
    return (
      <AdminEmptyState
        title="Nobody is paused or suspended"
        description="People whose posting is paused, or whose account is suspended, are listed here."
      />
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <li
          key={`${item.kind}-${item.accountId}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3"
        >
          <span className="flex flex-col">
            <span className="text-sm font-medium">{item.displayName}</span>
            <span className="text-xs text-muted-foreground">
              {item.kind === 'suspension'
                ? 'Account suspended'
                : `Can’t post until ${when(item.endsAt!)}`}
            </span>
          </span>
          {item.canLift ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              aria-label={
                item.kind === 'suspension'
                  ? `Restore ${item.displayName}’s account`
                  : `Let ${item.displayName} post again`
              }
              onClick={() => onLift(item)}
            >
              {item.kind === 'suspension' ? 'Restore account' : 'Let them post'}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Open and closed reports with one open beside them, and who is paused or suspended. */
export function ModerationQueue({
  orgId,
  initialReportId = null,
}: {
  orgId: string;
  /** From a notification's link. */
  initialReportId?: string | null;
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [tab, setTab] = React.useState<Tab>('open');
  const [queue, setQueue] = React.useState<ModerationQueueResponse | null>(null);
  const [restrictions, setRestrictions] = React.useState<MemberRestrictionVM[] | null>(
    null,
  );
  const [detail, setDetail] = React.useState<MessageReportDetailVM | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  const load = React.useCallback(
    async (next: Tab) => {
      if (next === 'restrictions') {
        setRestrictions(
          await api.get<MemberRestrictionVM[]>('/message-reports/restrictions', {
            orgId,
          }),
        );
        return;
      }
      setQueue(
        await api.get<ModerationQueueResponse>('/message-reports', { orgId, view: next }),
      );
    },
    [api, orgId],
  );

  const run = React.useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }, []);

  const open = React.useCallback(
    (id: string) =>
      run(async () => {
        setDetail(
          await api.get<MessageReportDetailVM>(
            `/message-reports/${encodeURIComponent(id)}`,
            { orgId },
          ),
        );
      }),
    [api, orgId, run],
  );

  React.useEffect(() => {
    load(tab).catch((failure) => setError(errorMessage(failure)));
  }, [load, tab]);

  React.useEffect(() => {
    if (initialReportId) void open(initialReportId);
  }, [initialReportId, open]);

  const act = (action: MessageReportAction) =>
    run(async () => {
      if (!detail) return;
      setDetail(
        await api.post<MessageReportDetailVM>(
          `/message-reports/${encodeURIComponent(detail.id)}/actions`,
          { orgId, ...action },
        ),
      );
      await load(tab);
    });

  const lift = (item: MemberRestrictionVM) =>
    run(async () => {
      setRestrictions(
        await api.post<MemberRestrictionVM[]>(
          `/message-reports/restrictions/${encodeURIComponent(item.accountId)}/lift`,
          { orgId, kind: item.kind },
        ),
      );
    });

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Reports" className="flex flex-wrap gap-2">
        {TABS.map(({ key, label }) => (
          <Button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            variant={tab === key ? 'default' : 'outline'}
            onClick={() => {
              if (key === tab) return;
              setTab(key);
              setQueue(null);
              setDetail(null);
              setError('');
            }}
          >
            {label}
            {key === 'open' && queue ? (
              <span className="ml-1 text-xs opacity-80">{queue.openCount}</span>
            ) : null}
          </Button>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {tab === 'restrictions' ? (
        restrictions ? (
          <Restrictions items={restrictions} busy={busy} onLift={lift} />
        ) : (
          <Loader2 aria-label="Loading" className="size-5 animate-spin" />
        )
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <div>
            {!queue ? (
              <Loader2 aria-label="Loading" className="size-5 animate-spin" />
            ) : queue.reports.length ? (
              <ul className="flex flex-col gap-2">
                {queue.reports.map((report) => (
                  <ReportRow
                    key={report.id}
                    report={report}
                    selected={detail?.id === report.id}
                    onSelect={() => void open(report.id)}
                  />
                ))}
              </ul>
            ) : (
              <AdminEmptyState
                title={tab === 'open' ? 'Nothing to look at' : 'No closed reports'}
                description={
                  tab === 'open'
                    ? 'When someone reports a message, it appears here.'
                    : 'Reports you close are kept here.'
                }
              />
            )}
          </div>
          {detail ? (
            <ReportDetail key={detail.id} detail={detail} busy={busy} onAct={act} />
          ) : null}
        </div>
      )}
    </div>
  );
}
