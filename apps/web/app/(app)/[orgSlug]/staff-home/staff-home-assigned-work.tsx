import Link from 'next/link';
import type { MyAssignedWorkVM } from '@iconicedu/shared-types';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AssignedWorkLists } from '@iconicedu/web/components/admin/assigned-work-lists';
import { StaffAwayEditor } from '@iconicedu/web/components/admin/staff-away-editor';
import { HOME_CARD, HOME_FOCUS, plural } from '../home/home-ui';

const SHOWN = 5;

/** What the reader looks after, and their open support requests. */
export function StaffHomeAssignedWork({
  work,
  orgId,
  orgSlug,
}: {
  /** Null when it could not be loaded. */
  work: MyAssignedWorkVM | null;
  orgId: string;
  orgSlug: string;
}) {
  // Someone with nothing assigned has no use for an empty card.
  if (
    work &&
    !work.families?.length &&
    !work.classrooms?.length &&
    !work.openRequests &&
    !work.away.length
  ) {
    return null;
  }
  return (
    <section aria-labelledby="staff-assigned" className={HOME_CARD}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 id="staff-assigned" className="text-base font-semibold">
          My families and classrooms
        </h3>
        {work?.openRequests ? (
          <Link
            href={`/${orgSlug}/admin/support?view=mine`}
            className={cn(
              'rounded-md text-sm font-medium text-primary hover:underline',
              HOME_FOCUS,
            )}
          >
            {plural(work.openRequests, 'open support request')}
          </Link>
        ) : null}
      </div>
      {work ? (
        <div className="flex flex-col gap-6">
          <AssignedWorkLists work={work} orgSlug={orgSlug} limit={SHOWN} linkToAll />
          <StaffAwayEditor orgId={orgId} initial={work.away} />
        </div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          This could not be loaded. Reload the page to try again.
        </p>
      )}
    </section>
  );
}
