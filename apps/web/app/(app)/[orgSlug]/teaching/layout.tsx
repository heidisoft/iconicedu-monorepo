import type { ReactNode } from 'react';

import { TeachingFrame } from './teaching-frame';

/** The menu and heading stay up while the pages under it change. */
export default async function TeachingLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  return <TeachingFrame basePath={`/${orgSlug}/teaching`}>{children}</TeachingFrame>;
}
