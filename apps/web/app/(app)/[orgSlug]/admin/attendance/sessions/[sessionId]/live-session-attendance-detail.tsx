import {
  ADMIN_LIST_ITEM_CLASS,
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import { AdminEditorCard } from '@iconicedu/web/components/admin/admin-editor-tabs';
import type { LiveSessionAttendanceDetailVM } from '@iconicedu/shared-types';
import {
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import type { LiveSessionQualityEventRow } from '@iconicedu/web/lib/admin/live-session-attendance';
import {
  formatAttendanceDateTime,
  formatAttendanceDuration,
  formatAttendancePercent,
  getParticipantAttendanceTone,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/attendance/sessions/live-session-attendance.utils';

type LiveSessionAttendanceDetailProps = {
  detail: LiveSessionAttendanceDetailVM;
  qualityEvents: LiveSessionQualityEventRow[];
};

const QUALITY_LEVEL_LABEL: Record<string, string> = {
  bad: 'Poor network',
  normal: 'Fair network',
  good: 'Network recovered',
  reconnecting: 'Reconnecting',
  fail: 'Connection failed',
};

export function LiveSessionAttendanceDetail({
  detail,
  qualityEvents,
}: LiveSessionAttendanceDetailProps) {
  return (
    <div className="grid gap-4">
      <AdminEditorCard
        title={detail.session.learningSpaceTitle ?? detail.session.channelTopic}
        description={`${detail.session.channelTopic} · ${formatAttendanceDateTime(detail.session.startedAt)}`}
        actions={
          <Badge
            variant={detail.session.status === 'failed' ? 'destructive' : 'secondary'}
            className="capitalize"
          >
            {detail.session.status}
          </Badge>
        }
      >
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3 lg:grid-cols-4">
          {(
            [
              [
                'Provider',
                <span key="p" className="capitalize">
                  {detail.session.provider}
                </span>,
              ],
              ['Started', formatAttendanceDateTime(detail.session.startedAt)],
              ['Ended', formatAttendanceDateTime(detail.session.endedAt)],
              [
                'Duration',
                formatAttendanceDuration(detail.session.metrics.durationSeconds),
              ],
              ['Expected', detail.session.metrics.expectedParticipantCount],
              ['Attendees', detail.session.metrics.attendeeCount],
              ['Full attendance', detail.session.metrics.fullAttendanceCount],
              ['Partial attendance', detail.session.metrics.partialAttendanceCount],
              ['No-show', detail.session.metrics.noShowCount],
              ['Full threshold', `${detail.policy.fullAttendanceThresholdPercent}%`],
              ['Started by', detail.session.startedBy?.profile.displayName ?? 'System'],
              [
                'Scope',
                <span key="s" className="capitalize">
                  {detail.session.scope}
                </span>,
              ],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </AdminEditorCard>

      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="border-b bg-muted/30 px-6 py-4">
          <h2 className="text-sm font-semibold">Participants</h2>
        </div>
        <Table className={ADMIN_TABLE_CLASS} aria-label="Participants">
          <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
            <TableRow>
              <TableHead>Participant</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Expected</TableHead>
              <TableHead>First joined</TableHead>
              <TableHead>Last left</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead>Required</TableHead>
              <TableHead>Attendance</TableHead>
              <TableHead>Joins</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {detail.participants.map((row) => (
              <TableRow key={row.ids.id}>
                <TableCell>
                  {row.participant?.profile.displayName ?? 'Unknown user'}
                </TableCell>
                <TableCell className="capitalize">
                  {row.participant?.kind ?? 'unknown'}
                </TableCell>
                <TableCell>{row.expectedToAttend ? 'Yes' : 'No'}</TableCell>
                <TableCell>{formatAttendanceDateTime(row.firstJoinedAt)}</TableCell>
                <TableCell>{formatAttendanceDateTime(row.lastLeftAt)}</TableCell>
                <TableCell>
                  {formatAttendanceDuration(row.creditedSeconds ?? row.totalSeconds)}
                </TableCell>
                <TableCell>{formatAttendanceDuration(row.requiredSeconds)}</TableCell>
                <TableCell>{formatAttendancePercent(row.attendanceRatio)}</TableCell>
                <TableCell>{row.joinCount}</TableCell>
                <TableCell>
                  <Badge
                    variant={getParticipantAttendanceTone(row.attendanceStatus)}
                    className="capitalize"
                  >
                    {row.attendanceStatus.replace('_', ' ')}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {detail.timeline?.length ? (
        <section
          aria-label="Timeline"
          className="overflow-hidden rounded-xl border bg-card"
        >
          <div className="border-b bg-muted/30 px-6 py-4">
            <h2 className="text-sm font-semibold">Timeline</h2>
          </div>
          <ul className="divide-y">
            {detail.timeline.map((event) => (
              <li
                key={event.id}
                className={`${ADMIN_LIST_ITEM_CLASS} flex items-center justify-between gap-4 text-sm`}
              >
                <div className="flex flex-col gap-1">
                  <span className="font-medium capitalize text-foreground">
                    {event.eventType.replace(/_/g, ' ')}
                  </span>
                  <span className="text-muted-foreground">
                    {event.participantDisplayName ??
                      event.providerParticipantId ??
                      'System'}
                  </span>
                </div>
                <div className="text-right text-muted-foreground">
                  <div>{formatAttendanceDateTime(event.occurredAt)}</div>
                  <div className="capitalize">{event.source.replace('_', ' ')}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {qualityEvents.length ? (
        <section
          aria-label="Connection quality issues"
          className="overflow-hidden rounded-xl border bg-card"
        >
          <div className="border-b bg-muted/30 px-6 py-4">
            <h2 className="text-sm font-semibold">Connection quality issues</h2>
          </div>
          <ul className="divide-y">
            {qualityEvents.map((event) => (
              <li
                key={event.id}
                className={`${ADMIN_LIST_ITEM_CLASS} flex items-center justify-between gap-4 text-sm`}
              >
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-foreground">
                    {event.display_name}
                  </span>
                  <Badge variant={event.level === 'good' ? 'secondary' : 'destructive'}>
                    {QUALITY_LEVEL_LABEL[event.level] ?? event.level}
                  </Badge>
                </div>
                <div className="text-right text-muted-foreground">
                  {formatAttendanceDateTime(event.occurred_at)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
