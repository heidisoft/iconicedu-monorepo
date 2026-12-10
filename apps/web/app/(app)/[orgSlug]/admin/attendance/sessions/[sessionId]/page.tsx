import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { LiveSessionAttendanceDetail } from '@iconicedu/web/app/(app)/[orgSlug]/admin/attendance/sessions/[sessionId]/live-session-attendance-detail';
import {
  getAdminLiveSessionAttendanceDetail,
  getAdminLiveSessionQualityEvents,
} from '@iconicedu/web/lib/admin/live-session-attendance';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = {
  title: 'Admin · Session attendance detail',
  description: 'Review participant attendance for a live session.',
};

export default async function AdminLiveSessionAttendanceDetailPage({
  params,
}: {
  params: Promise<{ orgSlug: string; sessionId: string }>;
}) {
  const { orgSlug, sessionId } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);

  if (!org) {
    notFound();
  }

  const detail = await getAdminLiveSessionAttendanceDetail(org.id, sessionId);
  if (!detail) {
    notFound();
  }
  const qualityEvents = await getAdminLiveSessionQualityEvents(org.id, sessionId);

  return (
    <AdminPageShell
      title="Session attendance detail"
      menu={<AdminAreaMenu area="classrooms" />}
    >
      <AdminPageHeading
        back={{ href: `/${orgSlug}/admin/attendance/sessions`, label: 'Attendance' }}
        title={detail.session.channelTopic}
        description="Live attendance for this session."
      />
      <LiveSessionAttendanceDetail detail={detail} qualityEvents={qualityEvents} />
    </AdminPageShell>
  );
}
