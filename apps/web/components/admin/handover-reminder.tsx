'use client';

import * as React from 'react';
import Link from 'next/link';
import type { StaffAssignedWorkVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/** What someone still looks after; null when nothing, or when it can't be known. */
export async function loadLeftoverWork(
  api: ReturnType<typeof createApiClient>,
  orgId: string,
  accountId: string,
): Promise<StaffAssignedWorkVM | null> {
  const work = await staffAssignmentsApi.person(api, orgId, accountId).catch(() => null);
  return work?.families?.length || work?.classrooms?.length ? work : null;
}

/** Said before someone stops being staff: what they leave, and where to hand it over. */
export function HandoverReminder({
  work,
  orgSlug,
  accountId,
}: {
  work: StaffAssignedWorkVM;
  orgSlug: string;
  accountId: string;
}) {
  const parts = [
    [work.families?.length ?? 0, 'family', 'families'] as const,
    [work.classrooms?.length ?? 0, 'classroom', 'classrooms'] as const,
  ]
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return (
    <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
      <p>
        They look after {parts.join(' and ')}. Without a handover, any they lead will show
        under Needs a lead, and their open support requests go to the team or back to
        Unassigned.
      </p>
      {work.canAssign ? (
        <Link
          href={`/${orgSlug}/admin/users/${encodeURIComponent(accountId)}?tab=assignments`}
          className="mt-1 inline-block rounded-md font-medium text-primary hover:underline"
        >
          Hand over first
        </Link>
      ) : null}
    </div>
  );
}

/** The same, loaded when `accountId` is someone about to be removed. */
export function HandoverReminderFor({
  orgId,
  orgSlug,
  accountId,
}: {
  orgId: string;
  orgSlug: string;
  accountId: string;
}) {
  const [work, setWork] = React.useState<StaffAssignedWorkVM | null>(null);
  React.useEffect(() => {
    let live = true;
    void loadLeftoverWork(
      createApiClient(createSupabaseBrowserClient()),
      orgId,
      accountId,
    ).then((next) => {
      if (live) setWork(next);
    });
    return () => {
      live = false;
    };
  }, [orgId, accountId]);
  return work ? (
    <HandoverReminder work={work} orgSlug={orgSlug} accountId={accountId} />
  ) : null;
}
