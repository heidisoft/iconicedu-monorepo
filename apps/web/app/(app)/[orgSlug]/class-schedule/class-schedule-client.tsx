'use client';

import { startTransition, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ClassScheduleContainer, DashboardHeader, toast } from '@iconicedu/ui-web';
import type { ClassScheduleViewVM, ClassScheduleVM } from '@iconicedu/shared-types';
import type {
  CancelSessionActionInput,
  EditSessionActionInput,
  EditSessionOutcome,
} from '@iconicedu/ui-web/components/class-schedule/session-action-types';
import { ScheduleDisplayTimeZoneProvider } from '@iconicedu/ui-web/components/shared/schedule-display-timezone-context';
import type { DisplayClassScheduleVM } from '@iconicedu/ui-web/lib/class-schedule-utils';
import { toScheduleDisplayDate } from '@iconicedu/ui-web/lib/schedule-display-timezone';
import { MyLessonActionsProvider } from '@iconicedu/web/components/lessons/my-lesson-actions-provider';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { lessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';
import {
  cancelStaffSession,
  editStaffSession,
} from '@iconicedu/web/lib/lessons/staff-session-changes';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import {
  applyCancelledSessionToSchedules,
  applyUpdatedSessionToSchedules,
  getBaseScheduleId,
  getEventOccurrenceKey,
} from '@iconicedu/web/app/(app)/[orgSlug]/class-schedule/class-schedule-client.utils';

type ClassScheduleClientProps = {
  events: ClassScheduleVM[];
  orgId: string;
  orgSlug: string;
  canCancelSessions: boolean;
  canEditSessions: boolean;
  timezone?: string | null;
};

export function ClassScheduleClient({
  events,
  orgId,
  orgSlug,
  canCancelSessions,
  canEditSessions,
  timezone,
}: ClassScheduleClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const dateParam = searchParams.get('date');
  const viewParam = searchParams.get('view');

  const initialDate = useMemo(() => {
    if (!dateParam) return toScheduleDisplayDate(new Date(), timezone) ?? new Date();
    const [year, month, day] = dateParam.split('-').map(Number);
    if (!year || !month || !day) return new Date();
    return new Date(year, month - 1, day);
  }, [dateParam, timezone]);

  const initialView = useMemo<ClassScheduleViewVM>(() => {
    if (viewParam === 'week' || viewParam === 'day' || viewParam === 'month') {
      return viewParam;
    }
    return 'week';
  }, [viewParam]);

  const [currentDate, setCurrentDate] = useState(initialDate);
  const [view, setView] = useState<ClassScheduleViewVM>(initialView);
  const [scheduleEvents, setScheduleEvents] = useState(events);

  useEffect(() => {
    setCurrentDate(initialDate);
  }, [initialDate]);

  useEffect(() => {
    setView(initialView);
  }, [initialView]);

  useEffect(() => {
    setScheduleEvents(events);
  }, [events]);

  const targetOf = (event: DisplayClassScheduleVM) => ({
    orgSlug,
    scheduleId: getBaseScheduleId(event.ids.id),
    occurrenceKey: getEventOccurrenceKey(event),
  });

  const handleCancelSession = async (
    event: DisplayClassScheduleVM,
    input: CancelSessionActionInput,
  ) => {
    try {
      const api = lessonsApi(createApiClient(createSupabaseBrowserClient()), orgId);
      const { message, result } = await cancelStaffSession(
        targetOf(event),
        input,
        api.staffCancel,
      );
      if (result)
        setScheduleEvents((currentEvents) =>
          applyCancelledSessionToSchedules(currentEvents, result),
        );
      toast.success(message);
      startTransition(() => router.refresh());
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Unable to cancel this session.',
      );
      throw error;
    }
  };

  const handleEditSession = async (
    event: DisplayClassScheduleVM,
    input: EditSessionActionInput,
  ): Promise<EditSessionOutcome | void> => {
    try {
      const { confirm, message, result } = await editStaffSession(targetOf(event), input);
      if (confirm) return confirm;
      // A series edit has no single result; the refresh shows it.
      if (result)
        setScheduleEvents((currentEvents) =>
          applyUpdatedSessionToSchedules(currentEvents, result),
        );
      toast.success(message);
      startTransition(() => router.refresh());
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Unable to update this session.',
      );
      throw error;
    }
  };

  return (
    <ScheduleDisplayTimeZoneProvider timezone={timezone}>
      <MyLessonActionsProvider
        orgId={orgId}
        orgSlug={orgSlug}
        canManageSessions={canCancelSessions}
        timeZone={timezone}
      >
        <div className="flex flex-col h-[calc(100vh-3.5rem)]">
          <DashboardHeader title="Calendar" />
          <ClassScheduleContainer
            currentDate={currentDate}
            view={view}
            onViewChange={setView}
            onDateSelect={setCurrentDate}
            events={scheduleEvents}
            canCancelSessions={canCancelSessions}
            canEditSessions={canEditSessions}
            editFullScheduleHref={canEditSessions ? `/${orgSlug}/admin/classrooms` : null}
            onCancelSession={handleCancelSession}
            onEditSession={handleEditSession}
          />
        </div>
      </MyLessonActionsProvider>
    </ScheduleDisplayTimeZoneProvider>
  );
}
