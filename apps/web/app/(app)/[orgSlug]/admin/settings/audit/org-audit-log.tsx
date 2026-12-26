'use client';

import { AuditEventList } from '@iconicedu/web/components/audit/audit-event-list';

/** Every change in the organization the reader may see (ADR-031). */
export function OrgAuditLog({ orgId }: { orgId: string }) {
  const base = `/audit/${encodeURIComponent(orgId)}`;
  return (
    <AuditEventList
      path={base}
      exportPath={`${base}/export`}
      ariaLabel="Audit events"
      emptyTitle="Nothing recorded yet"
      emptyDescription="Changes to roles, rules, billing, classrooms and people appear here as they happen."
    />
  );
}
