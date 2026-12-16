import 'server-only';

import type { ClassroomDefaultsVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

/**
 * The organization's classroom defaults (Settings → Classrooms), or null when the
 * API cannot answer: the editor then starts from the platform defaults.
 */
export async function loadClassroomDefaults(
  orgId: string,
): Promise<ClassroomDefaultsVM | null> {
  try {
    return await createApiClient(
      await createSupabaseServerClient(),
    ).get<ClassroomDefaultsVM>(
      `/classroom-defaults/${encodeURIComponent(orgId)}`,
      undefined,
      { cache: 'no-store' },
    );
  } catch {
    return null;
  }
}
