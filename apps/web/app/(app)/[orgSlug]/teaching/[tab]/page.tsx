import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { TeachingScreen } from '../teaching-screen';
import { teachingSection } from '../teaching-sections';

type Props = { params: Promise<{ orgSlug: string; tab: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { title, description } = teachingSection((await params).tab);
  return { title, description };
}

export default async function TeachingTabPage({ params }: Props) {
  const { orgSlug, tab } = await params;
  const { id } = teachingSection(tab);
  if (id !== tab) redirect(`/${orgSlug}/teaching/${id}`);

  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  return <TeachingScreen orgId={org.id} tab={id} />;
}
