import { cache } from 'react';
import type { OrgVM } from '@iconicedu/shared-types';

import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

/**
 * The org a page's URL names, looked up once per request: the layouts and the page
 * of one request share the answer instead of each asking the database.
 */
export const getRequestOrgBySlug = cache(
  async (orgSlug: string): Promise<OrgVM | null> =>
    buildOrgBySlug(await createSupabaseServerClient(), orgSlug),
);
