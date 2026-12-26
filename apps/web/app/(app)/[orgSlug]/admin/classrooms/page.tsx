import type { Metadata } from 'next';
import { permanentRedirect } from 'next/navigation';

import { renderClassroomsViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classrooms-view-page';
import {
  classroomListHref,
  resolveClassroomView,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classroom-views';

export const metadata: Metadata = {
  title: 'Admin · Classrooms',
  description: 'Review and manage classrooms, subjects, and visibility settings.',
};

export default async function AdminLearningSpacesPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const view = resolveClassroomView((await searchParams).view);
  if (view !== 'all') permanentRedirect(classroomListHref(orgSlug, view));
  return renderClassroomsViewPage(orgSlug, 'all');
}
