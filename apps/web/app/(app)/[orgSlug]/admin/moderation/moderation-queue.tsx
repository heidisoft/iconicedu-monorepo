'use client';

import * as React from 'react';
import { Clock, Lock, Paperclip } from 'lucide-react';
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
import { AdminNativeSelect } from '@iconicedu/web/components/admin/admin-form';
import {
  AdminDetailCard,
  AdminDetailSection,
  AdminQueueLayout,
  AdminQueueList,
  AdminQueuePlaceholder,
  AdminQueueRow,
  AdminQueueSkeleton,
  AdminQueueTabs,
  AdminTimeline,
} from '@iconicedu/web/components/admin/admin-queue';
import {
  AdminEmptyState,
  AdminTableCard,
} from '@iconicedu/web/components/admin/admin-table-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Tab = ModerationView | 'restrictions';
const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'open', label: 'Open' },
  { key: 'closed', label: 'Closed' },
  { key: 'restrictions', label: 'Paused and suspended' },
];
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
    <AdminQueueRow selected={selected} onSelect={onSelect}>
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant={report.reason === 'child_safety' ? 'destructive' : 'outline'}>
          {MESSAGE_REPORT_REASON_DETAILS[report.reason].label}
        </Badge>
        {report.isConfidential ? (
          <Badge variant="outline" className="gap-1">
            <Lock aria-hidden className="size-3" /> Confidential
          </Badge>
        ) : null}
        {report.otherReports ? (
          <span>
            {report.otherReports} more {report.otherReports === 1 ? 'report' : 'reports'}
          </span>
        ) : null}
        {report.outcome ? (
          <span>{MESSAGE_REPORT_OUTCOME_LABELS[report.outcome]}</span>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1">
          <Clock aria-hidden className="size-3" />
          {when(report.createdAt)}
        </span>
      </span>
      <span className="line-clamp-2 text-sm font-medium">
        {report.snippet ?? 'No words to show'}
      </span>
      <span className="text-xs text-muted-foreground">
        By {report.subject.displayName}
        {report.conversation ? ` in ${report.conversation.label}` : ''}
      </span>
    </AdminQueueRow>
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
    <AdminDetailCard
      label="Report"
      header={
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className={
                detail.status === 'open'
                  ? 'border-warning/30 bg-warning/10 text-warning'
                  : 'border-success/30 bg-success/10 text-success'
              }
            >
              {detail.status === 'open' ? 'Open' : 'Closed'}
            </Badge>
          </div>
          <h2 className="text-base font-semibold">
            {MESSAGE_REPORT_REASON_DETAILS[detail.reason].label}
          </h2>
          <p className="text-sm text-muted-foreground">
            {detail.reporter.displayName} reported a message by {name}
            {detail.conversation ? ` in ${detail.conversation.label}` : ''} on{' '}
            {when(detail.createdAt)}. {name} isn’t told who reported it.
          </p>
          {detail.note ? (
            <blockquote className="mt-1 border-l-2 border-border pl-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
              {detail.note}
            </blockquote>
          ) : null}
        </>
      }
    >
      <AdminDetailSection
        title="What was said"
        description={
          detail.isErased
            ? 'The copy was erased when the retention period ended.'
            : 'A copy from the moment it was reported. Editing or deleting the message doesn’t change it.'
        }
      >
        <ul className="flex flex-col gap-2">
          {detail.messages.map((message) => (
            <li
              key={message.id}
              aria-current={message.isReported ? 'true' : undefined}
              className={cn(
                'rounded-lg border px-3 py-2 text-sm',
                message.isReported
                  ? 'border-destructive/40 bg-destructive/5'
                  : 'border-transparent bg-muted/40 text-muted-foreground',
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
      </AdminDetailSection>

      {detail.status === 'open' ? (
        <AdminDetailSection title="What to do">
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
              <AdminNativeSelect
                id="pause-length"
                className="w-auto"
                value={hours}
                disabled={busy}
                onChange={(event) => setHours(Number(event.target.value))}
              >
                {POSTING_PAUSE_OPTIONS.map((option) => (
                  <option key={option.hours} value={option.hours}>
                    {option.label}
                  </option>
                ))}
              </AdminNativeSelect>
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
          <div className="flex justify-end border-t border-border/60 pt-3">
            <Button
              type="button"
              disabled={busy}
              onClick={() => onAct({ action: 'close' })}
            >
              {acted ? 'Close report' : 'Close without action'}
            </Button>
          </div>
        </AdminDetailSection>
      ) : null}

      {detail.events.length ? (
        <AdminDetailSection title="History">
          <AdminTimeline
            items={detail.events.map((event) => ({
              id: event.id,
              text: describeReportEvent(event),
              when: when(event.createdAt),
            }))}
          />
        </AdminDetailSection>
      ) : null}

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
    </AdminDetailCard>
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
        className="m-6"
        title="Nobody is paused or suspended"
        description="People whose posting is paused, or whose account is suspended, are listed here."
      />
    );
  }
  return (
    <ul className="divide-y divide-border/60">
      {items.map((item) => (
        <li
          key={`${item.kind}-${item.accountId}`}
          className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 hover:bg-muted/30"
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
              size="sm"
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

  const selectTab = (key: Tab) => {
    if (key === tab) return;
    setTab(key);
    setQueue(null);
    setDetail(null);
    setError('');
  };
  const tabs = TABS.map(({ key, label }) => ({
    id: key,
    label,
    count: key === 'open' && queue ? queue.openCount : undefined,
  }));
  const toolbar = (
    <AdminQueueTabs label="Reports" tabs={tabs} active={tab} onSelect={selectTab} />
  );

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
      {tab === 'restrictions' ? (
        <AdminTableCard loading={busy} toolbar={toolbar}>
          {restrictions ? (
            <Restrictions items={restrictions} busy={busy} onLift={lift} />
          ) : (
            <AdminQueueSkeleton rows={3} />
          )}
        </AdminTableCard>
      ) : (
        <AdminQueueLayout
          list={
            <AdminTableCard loading={busy} toolbar={toolbar}>
              {!queue ? (
                <AdminQueueSkeleton />
              ) : queue.reports.length ? (
                <AdminQueueList>
                  {queue.reports.map((report) => (
                    <ReportRow
                      key={report.id}
                      report={report}
                      selected={detail?.id === report.id}
                      onSelect={() => void open(report.id)}
                    />
                  ))}
                </AdminQueueList>
              ) : (
                <AdminEmptyState
                  className="m-6"
                  title={tab === 'open' ? 'Nothing to look at' : 'No closed reports'}
                  description={
                    tab === 'open'
                      ? 'When someone reports a message, it appears here.'
                      : 'Reports you close are kept here.'
                  }
                />
              )}
            </AdminTableCard>
          }
          detail={
            detail ? (
              <ReportDetail key={detail.id} detail={detail} busy={busy} onAct={act} />
            ) : (
              <AdminQueuePlaceholder>
                Choose a report to see it here.
              </AdminQueuePlaceholder>
            )
          }
        />
      )}
    </div>
  );
}
