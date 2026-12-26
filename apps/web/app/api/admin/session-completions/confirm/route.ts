import { NextResponse } from 'next/server';

import { confirmSessionCompletionAsAdmin } from '@iconicedu/web/lib/api/session-completions';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

type ConfirmRequestBody = {
  orgId?: string;
  scheduleId?: string;
  occurrenceKey?: string;
  verifiedMinutes?: number;
  verificationNote?: string;
};

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as ConfirmRequestBody | null;
  const { orgId, scheduleId, occurrenceKey, verifiedMinutes, verificationNote } =
    body ?? {};

  if (!orgId || !scheduleId || !occurrenceKey) {
    return NextResponse.json(
      { success: false, message: 'orgId, scheduleId, and occurrenceKey are required' },
      { status: 400 },
    );
  }

  const authContext = await requireAdminOrgContext(orgId, {
    allowStaff: true,
    permission: 'classrooms.attendance',
    // apps/api checks the session's classroom, so a team's permission counts (ADR-037).
    teams: true,
  });
  if (!authContext.ok) {
    return NextResponse.json(
      { success: false, message: authContext.message },
      { status: authContext.status },
    );
  }

  try {
    const supabase = await createSupabaseServerClient();
    const result = await confirmSessionCompletionAsAdmin(supabase, {
      orgId,
      scheduleId,
      occurrenceKey,
      verifiedMinutes,
      verificationNote,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : 'Unable to confirm session.',
      },
      { status: 500 },
    );
  }
}
