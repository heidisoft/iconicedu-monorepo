'use client';

import * as React from 'react';
import Link from 'next/link';
import type { FamilyBillingClassroomVM } from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { classroomCostLine } from '@iconicedu/web/lib/billing/classroom-cost';
import { familyBillingApi } from '@iconicedu/web/lib/billing/family-billing.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type FamilyBillingApi = Pick<
  ReturnType<typeof familyBillingApi>,
  'myFamilies' | 'summary'
>;

type Found = { familyId: string; classroom: FamilyBillingClassroomVM };

/**
 * TASK-022: from a classroom, a guardian who manages the family's billing
 * opens Billing on this classroom and sees what it costs. Shows nothing for
 * anyone else, or when the classroom is not a booked one.
 */
export function ClassroomBillingLink({
  orgId,
  orgSlug,
  classroomId,
  api: injectedApi,
}: {
  orgId: string;
  orgSlug: string;
  classroomId: string;
  /** Replaceable in tests. */
  api?: FamilyBillingApi;
}) {
  const [found, setFound] = React.useState<Found | null>(null);

  React.useEffect(() => {
    let active = true;
    const api =
      injectedApi ??
      familyBillingApi(createApiClient(createSupabaseBrowserClient()), orgId);
    void (async () => {
      try {
        const { families } = await api.myFamilies();
        for (const family of families.filter((row) => row.canManageBilling)) {
          const summary = await api.summary(family.familyId);
          const classroom = summary.classrooms.find(
            (row) => row.classroomId === classroomId,
          );
          if (classroom) {
            if (active) setFound({ familyId: family.familyId, classroom });
            return;
          }
        }
      } catch {
        // Billing off for the organization, or not a billing guardian: no link.
      }
    })();
    return () => {
      active = false;
    };
  }, [classroomId, injectedApi, orgId]);

  if (!found) return null;
  const href = `/${orgSlug}/billing?family=${encodeURIComponent(found.familyId)}&classroom=${encodeURIComponent(classroomId)}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm">
      <span className="text-muted-foreground">{classroomCostLine(found.classroom)}</span>
      <Link
        href={href}
        className="font-medium text-primary underline-offset-4 hover:underline"
      >
        Billing for this classroom
      </Link>
    </div>
  );
}
