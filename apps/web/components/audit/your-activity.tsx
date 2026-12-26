'use client';

import { AuditEventList } from '@iconicedu/web/components/audit/audit-event-list';
import { SignInActivity } from '@iconicedu/web/components/audit/sign-in-activity';

/**
 * Your activity (ADR-031): what you did, and what was done to you, your children or
 * your family. Reviews of private messages are never listed here.
 */
export function YourActivity({ orgId }: { orgId: string }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">Your activity</h2>
        <p className="text-sm text-muted-foreground">
          Changes you made, and changes made to your account, your children or your
          family’s billing.
        </p>
      </div>
      <AuditEventList
        path={`/audit/${encodeURIComponent(orgId)}/me`}
        ariaLabel="Your activity"
        emptyTitle="Nothing yet"
        emptyDescription="Changes to your account and your family show here as they happen."
      />
      <SignInActivity orgId={orgId} />
    </section>
  );
}
