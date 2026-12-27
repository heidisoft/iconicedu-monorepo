'use client';

import Link from 'next/link';
import type {
  FamilyBillingAccountVM,
  FamilyBillingClassroomVM,
  FamilyPaymentSelection,
} from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import { classroomCostLine } from '@iconicedu/web/lib/billing/classroom-cost';
import { BILLING_SECTION } from './billing-ui';

/** Billing opened from a classroom (TASK-022): what that one costs, and paying its bills. */
export function LinkedClassroomCard({
  classroom,
  account,
  orgSlug,
  canPay,
  onPay,
}: {
  classroom: FamilyBillingClassroomVM;
  account: FamilyBillingAccountVM | undefined;
  orgSlug: string;
  canPay: boolean;
  onPay: (account: FamilyBillingAccountVM, selection: FamilyPaymentSelection) => void;
}) {
  const itemIds = (account?.openItems ?? [])
    .filter((item) => classroom.openDocumentIds?.includes(item.id))
    .map((item) => item.id);
  const title = classroom.classroomTitle ?? 'Classroom';
  const channelId = classroom.channelIds?.[0];
  return (
    <section
      aria-label={`Billing for ${title}`}
      className={`${BILLING_SECTION} flex flex-wrap items-center justify-between gap-4`}
    >
      <div className="min-w-0">
        <h2 className="text-base font-semibold break-words">
          {title}
          {classroom.learnerName ? ` · ${classroom.learnerName}` : ''}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {classroomCostLine(classroom)}
          {classroom.status === 'paused' ? ' · Paused' : ''}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {channelId ? (
          <Button asChild size="sm" variant="ghost">
            <Link href={`/${orgSlug}/s/${channelId}`}>Back to classroom</Link>
          </Button>
        ) : null}
        {account && canPay && itemIds.length ? (
          <Button size="sm" variant="outline" onClick={() => onPay(account, { itemIds })}>
            Pay for this classroom
          </Button>
        ) : null}
      </div>
    </section>
  );
}
