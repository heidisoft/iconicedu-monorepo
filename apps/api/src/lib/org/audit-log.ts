import { InternalServerErrorException } from '@nestjs/common';
import type { ApiAuditAction } from '@iconicedu/shared-types';
import type { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { getRequestContext } from '@iconicedu/api/observability/request-context';
import { scrubAuditValues } from '@iconicedu/api/modules/audit/audit.service';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

/** The changes the API records itself (ADR-031). */
export type OrgAuditAction = ApiAuditAction;

export type OrgAuditEventInput = {
  orgId: string;
  actorAccountId: string | null;
  action: OrgAuditAction;
  targetType?: string | null;
  targetId?: string | null;
  /** What changed: before and after values, names. Never secrets or message text. */
  details?: Record<string, unknown>;
  /** The people the change is about, who may see it in Your activity. */
  subjectAccountIds?: string[];
};

/**
 * Appends one event to the audit log (`audit_events`) for code that writes through
 * the Supabase service client. Code that writes through Prisma uses AuditService
 * inside its transaction. Callers record after the change succeeds; a failure to
 * record fails the request, so a change is never left unrecorded.
 */
export async function recordOrgAuditEvent(
  supabase: ServiceClient,
  event: OrgAuditEventInput,
): Promise<void> {
  const context = getRequestContext();
  const { error } = await supabase.from('audit_events').insert({
    org_id: event.orgId,
    actor_kind: event.actorAccountId ? 'account' : 'system',
    actor_account_id: event.actorAccountId,
    action: event.action,
    target_type: event.targetType ?? null,
    target_id: event.targetId ?? null,
    details: scrubAuditValues(event.details ?? {}),
    subject_account_ids: event.subjectAccountIds ?? [],
    source: context ? 'api' : 'job',
    request_id: context?.requestId ?? null,
  });
  if (error) throw new InternalServerErrorException('Could not record the change');
}
