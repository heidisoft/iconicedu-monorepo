'use client';

import { useState } from 'react';
import { Button } from '@iconicedu/ui-web/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@iconicedu/ui-web/ui/tooltip';
import { CalendarCog, CalendarDays, CalendarX, Pencil, X } from 'lucide-react';
import type { DisplayClassScheduleVM } from '@iconicedu/ui-web/lib/class-schedule-utils';
import { lessonRefOf } from '@iconicedu/ui-web/lib/lesson-ref';
import { useSessionBookingLoader } from '@iconicedu/ui-web/components/class-schedule/lesson-actions-slot';
import {
  CancelSessionDialog,
  EditSessionDialog,
  type EditableSession,
} from '@iconicedu/ui-web/components/class-schedule/session-dialogs';
import type {
  CancelSessionActionInput,
  EditSessionActionInput,
  EditSessionOutcome,
} from '@iconicedu/ui-web/components/class-schedule/session-action-types';

interface EventActionsProps {
  event: DisplayClassScheduleVM;
  onClose: () => void;
  canCancelSession?: boolean;
  canEditSession?: boolean;
  onCancelSession?: (
    event: DisplayClassScheduleVM,
    input: CancelSessionActionInput,
  ) => Promise<void>;
  onEditSession?: (
    event: DisplayClassScheduleVM,
    input: EditSessionActionInput,
  ) => Promise<EditSessionOutcome | void>;
}

/** Whether this recurring event's rule is the simple weekly/single-weekday
 * shape the "This and following"/"All events" quick-edit scopes support.
 * Must match `assertSimpleWeeklyRecurrence` on the API exactly (requires
 * exactly one `byWeekday` entry, not zero-or-one) — a looser client check
 * would show the option only to have the server reject it on submit. */
function isSimpleWeeklyRecurrence(event: DisplayClassScheduleVM) {
  const rule = event.recurrence?.rule;
  if (!rule || rule.frequency !== 'weekly') return false;
  return rule.byWeekday?.length === 1;
}

function toEditableSession(event: DisplayClassScheduleVM): EditableSession {
  return {
    id: event.ids.id,
    startAt: event.startAt,
    endAt: event.endAt,
    timezone: event.timezone ?? 'UTC',
    recurring: event.ids.id.includes('__'),
    simpleWeekly: isSimpleWeeklyRecurrence(event),
    originalStartAt: event.uiState?.originalStartAt,
    originalEndAt: event.uiState?.originalEndAt,
    reason: event.uiState?.reason,
  };
}

export function EventActions({
  event,
  onClose,
  canCancelSession = false,
  canEditSession = false,
  onCancelSession,
  onEditSession,
}: EventActionsProps) {
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const loadBooking = useSessionBookingLoader();
  const lessonRef = lessonRefOf(event);
  const readBooking = loadBooking && lessonRef ? () => loadBooking(lessonRef) : undefined;
  const scheduleTabLink =
    event.source.kind === 'class_session' && event.source.channelId
      ? (() => {
          if (typeof window === 'undefined') {
            return `/s/${event.source.channelId}#sessions`;
          }
          const firstSegment = window.location.pathname.split('/').filter(Boolean)[0];
          const orgBasePath = firstSegment ? `/${firstSegment}` : '';
          return `${orgBasePath}/s/${event.source.channelId}#sessions`;
        })()
      : null;
  const fullScheduleEditLink =
    event.source.kind === 'class_session' && event.source.learningSpaceId
      ? (() => {
          if (typeof window === 'undefined') {
            return `/admin/classrooms/${event.source.learningSpaceId}`;
          }
          const firstSegment = window.location.pathname.split('/').filter(Boolean)[0];
          const orgBasePath = firstSegment ? `/${firstSegment}` : '';
          return `${orgBasePath}/admin/classrooms/${event.source.learningSpaceId}`;
        })()
      : null;
  const showSessionActionButtons =
    event.status !== 'cancelled' && event.source.kind === 'class_session';
  const showCancelSessionButton =
    showSessionActionButtons && canCancelSession && Boolean(onCancelSession);
  const showEditSessionButton =
    showSessionActionButtons && canEditSession && Boolean(onEditSession);
  const showEditFullScheduleButton =
    showSessionActionButtons && canEditSession && Boolean(fullScheduleEditLink);
  // Closes the details too once the change is saved.
  const closeAfter =
    <Input, Result>(save: (input: Input) => Promise<Result>) =>
    async (input: Input) => {
      const result = await save(input);
      if (!result) onClose();
      return result;
    };

  return (
    <>
      <div className="flex justify-between items-center gap-3">
        <div className="flex gap-2 flex-wrap">
          {scheduleTabLink ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="outline"
                  asChild
                  aria-label="View full schedule"
                >
                  <a href={scheduleTabLink}>
                    <CalendarDays className="h-4 w-4" />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent>View full schedule</TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label="View full schedule"
                    disabled
                  >
                    <CalendarDays className="h-4 w-4" />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>View full schedule</TooltipContent>
            </Tooltip>
          )}
          {showEditFullScheduleButton && fullScheduleEditLink ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="outline"
                  asChild
                  aria-label="Edit full schedule"
                >
                  <a href={fullScheduleEditLink}>
                    <CalendarCog className="h-4 w-4" />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Edit full schedule</TooltipContent>
            </Tooltip>
          ) : null}
          {showEditSessionButton ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Edit this session"
                  onClick={() => setEditDialogOpen(true)}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Edit this session</TooltipContent>
            </Tooltip>
          ) : null}
          {showCancelSessionButton ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="destructive"
                  aria-label="Cancel session"
                  onClick={() => setCancelDialogOpen(true)}
                >
                  <CalendarX className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Cancel session</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Close</TooltipContent>
        </Tooltip>
      </div>
      {onCancelSession ? (
        <CancelSessionDialog
          open={cancelDialogOpen}
          onOpenChange={setCancelDialogOpen}
          session={toEditableSession(event)}
          loadBooking={readBooking}
          onConfirm={closeAfter((input: CancelSessionActionInput) =>
            onCancelSession(event, input),
          )}
        />
      ) : null}
      {onEditSession ? (
        <EditSessionDialog
          session={toEditableSession(event)}
          open={editDialogOpen}
          onOpenChange={setEditDialogOpen}
          loadBooking={readBooking}
          onSave={closeAfter((input: EditSessionActionInput) =>
            onEditSession(event, input),
          )}
        />
      ) : null}
    </>
  );
}
