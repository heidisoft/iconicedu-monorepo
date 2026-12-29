'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ClassroomBillingVM } from '@iconicedu/shared-types';
import {
  ActionStatus,
  useStaffAction,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';
import { LessonChangesPanel } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/lesson-changes-panel';
import { RateNotice } from '@iconicedu/web/components/rates/rate-list';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  billingOperationsApi,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  tutorRatesAdminApi,
  type TutorRatesAdminApi,
} from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { classStudents } from './class-students';

/**
 * On a classroom's admin page: change one lesson, book an extra one, or change the
 * class's tutor, time, subject or billing from a date (TASK-014–016). The forms are the
 * ones under Billing → Classroom tools, already set to this class's students.
 */
export function ClassChangesPanel({
  orgId,
  classroomId,
  api,
  ops,
}: {
  orgId: string;
  classroomId: string;
  api?: Pick<TutorRatesAdminApi, 'classroomBilling'>;
  ops?: BillingOperationsApi;
}) {
  const router = useRouter();
  const clients = useMemo(() => {
    const client = createApiClient(createSupabaseBrowserClient());
    return {
      rates: api ?? tutorRatesAdminApi(client, orgId),
      ops: ops ?? billingOperationsApi(client, orgId),
    };
  }, [api, ops, orgId]);
  const [billing, setBilling] = useState<ClassroomBillingVM>();
  const { error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(
      () =>
        clients.rates.classroomBilling(
          classroomId,
          new Date().toISOString().slice(0, 10),
        ),
      { fallback: "Could not load this class's students." },
    );
    if (result) setBilling(result);
  }, [classroomId, clients, run]);

  useEffect(() => {
    void load();
  }, [load]);

  const students = useMemo(() => (billing ? classStudents(billing) : []), [billing]);

  return (
    <div className="space-y-6">
      <ActionStatus error={error} notice={notice} />
      {billing && !students.length ? (
        <RateNotice>
          This class isn’t in billing yet, so change its lessons and times under Schedule.
        </RateNotice>
      ) : null}
      {students.length ? (
        <LessonChangesPanel
          ops={clients.ops}
          students={students}
          onChanged={() => {
            void load();
            // The editor's other tabs show the class's tutor and schedule.
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
