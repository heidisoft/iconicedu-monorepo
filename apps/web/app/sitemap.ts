import type { MetadataRoute } from 'next';
import { absoluteUrl, allPublicSeoPages } from '@iconicedu/web/app/(marketing)/seo';
import { listCommunityPages } from '@iconicedu/web/lib/community/community-pages';

// Community pages come and go with their authors' permission.
export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const communityPages = await listCommunityPages();

  return [
    ...allPublicSeoPages().map((page) => ({
      url: absoluteUrl(page.path),
      lastModified: now,
      changeFrequency: page.changeFrequency,
      priority: page.priority,
    })),
    ...communityPages.map((page) => ({
      url: absoluteUrl(`/community/${page.slug}`),
      lastModified: new Date(page.publishedAt),
      changeFrequency: 'monthly' as const,
      priority: 0.4,
    })),
  ];
}
