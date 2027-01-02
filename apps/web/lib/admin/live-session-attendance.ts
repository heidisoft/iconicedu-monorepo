import type {
  LiveSessionQualityEventVM,
  LiveSessionAttendanceDetailVM,
} from '@iconicedu/shared-types';

import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

/**
 * One live session's attendance, from apps/api (`GET /live-sessions/:id/attendance`),
 * which checks `classrooms.attendance`. Null when there is no such session, or the
 * person may not see it.
 */
export async function getAdminLiveSessionAttendanceDetail(
  orgId: string,
  liveSessionId: string,
): Promise<LiveSessionAttendanceDetailVM | null> {
  if (!orgId || !liveSessionId) {
    return null;
  }

  const supabase = await createSupabaseServerClient();
  try {
    return await createApiClient(supabase).get<LiveSessionAttendanceDetailVM>(
      `/live-sessions/${encodeURIComponent(liveSessionId)}/attendance`,
      { orgId },
      { cache: 'no-store' },
    );
  } catch (error) {
    if (error instanceof ApiHttpError && (error.status === 403 || error.status === 404)) {
      return null;
    }
    throw error;
  }
}

export type LiveSessionQualityEventRow = LiveSessionQualityEventVM;

export async function getAdminLiveSessionQualityEvents(
  orgId: string,
  liveSessionId: string,
): Promise<LiveSessionQualityEventVM[]> {
  if (!orgId || !liveSessionId) return [];
  const supabase = await createSupabaseServerClient();
  return createApiClient(supabase).get<LiveSessionQualityEventVM[]>(
    `/live-sessions/${encodeURIComponent(liveSessionId)}/quality-events`,
    { orgId },
    { cache: 'no-store' },
  );
}
