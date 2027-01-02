import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdminClassroomDetailVM } from '@iconicedu/shared-types';

import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';

/**
 * An admin classroom with its primary channel and edit context, from apps/api
 * (`GET /admin/learning-spaces/:id`), which checks the person may view it. Null when
 * there is no such classroom.
 */
export async function getAdminClassroomDetail(
  supabase: SupabaseClient,
  orgId: string,
  learningSpaceId: string,
): Promise<AdminClassroomDetailVM | null> {
  try {
    return await createApiClient(supabase).get<AdminClassroomDetailVM>(
      `/admin/learning-spaces/${encodeURIComponent(learningSpaceId)}`,
      { orgId },
      { cache: 'no-store' },
    );
  } catch (error) {
    if (error instanceof ApiHttpError && error.status === 404) return null;
    throw error;
  }
}
