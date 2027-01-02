import type { CommunityPageVM } from '@iconicedu/shared-types';
import { ApiHttpError, createPublicApiClient } from '@iconicedu/web/lib/api/http-client';

/** A public page, or null when it doesn't exist or is no longer public. */
export async function getCommunityPage(slug: string): Promise<CommunityPageVM | null> {
  try {
    return await createPublicApiClient().get<CommunityPageVM>(
      `/community-pages/${encodeURIComponent(slug)}`,
      undefined,
      { cache: 'no-store' },
    );
  } catch (error) {
    if (error instanceof ApiHttpError && error.status === 404) return null;
    throw error;
  }
}

/** For the sitemap, which has to work without the API too. */
export async function listCommunityPages(): Promise<
  Array<{ slug: string; publishedAt: string }>
> {
  try {
    return await createPublicApiClient().get<
      Array<{ slug: string; publishedAt: string }>
    >('/community-pages', undefined, { cache: 'no-store' });
  } catch {
    return [];
  }
}
