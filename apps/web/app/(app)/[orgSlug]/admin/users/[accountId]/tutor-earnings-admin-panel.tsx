'use client';

import { useEffect, useMemo, useState } from 'react';
import type { StaffTutorEarningsVM } from '@iconicedu/shared-types';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffTutorEarningsApi } from '@iconicedu/web/lib/billing/tutor-earnings.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { TutorEarningsDetails } from '@iconicedu/web/app/(app)/[orgSlug]/earnings/tutor-earnings-screen';
import { EarningsSkeleton } from '@iconicedu/web/app/(app)/[orgSlug]/earnings/earnings-skeleton';

type StaffEarningsLoader = Pick<ReturnType<typeof staffTutorEarningsApi>, 'tutor'>;

/**
 * One tutor's pay this month and next, cover-ups they owe and their payouts, on their admin
 * page. For `billing.view` from the role, or from a team that looks after the tutor
 * (ADR-037); apps/api decides. Family prices show only for the role.
 */
export function TutorEarningsAdminPanel({
  orgId,
  tutorProfileId,
  api,
}: {
  orgId: string;
  tutorProfileId: string;
  /** Test seam; defaults to the signed-in API client. */
  api?: StaffEarningsLoader;
}) {
  const client = useMemo(
    () =>
      api ?? staffTutorEarningsApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [api, orgId],
  );
  const [earnings, setEarnings] = useState<StaffTutorEarningsVM>();
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    client
      .tutor(tutorProfileId)
      .then((result) => active && setEarnings(result))
      .catch(
        (failure: unknown) =>
          active &&
          setError(
            failure instanceof ApiHttpError && failure.status === 403
              ? 'You can see the earnings of tutors your team looks after, and this tutor isn’t one of them.'
              : 'Could not load their earnings. Reload the page to try again.',
          ),
      );
    return () => {
      active = false;
    };
  }, [client, tutorProfileId]);

  if (error)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {error}
      </p>
    );
  if (!earnings) return <EarningsSkeleton />;
  return (
    <TutorEarningsDetails
      earnings={earnings}
      reader="staff"
      showsFamilyPrice={earnings.showsFamilyPrice}
    />
  );
}
