import { redirect } from 'next/navigation';

import { teachingSection } from './teaching-sections';

/**
 * Each Teaching page has its own address. This one opens the first, or the page an older
 * `?tab=` link names: notices already sent keep those.
 */
export default async function TeachingPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const [{ orgSlug }, { tab }] = await Promise.all([params, searchParams]);
  const { id } = teachingSection(typeof tab === 'string' ? tab : null);
  redirect(`/${orgSlug}/teaching/${id}`);
}
