import { InternalServerErrorException } from '@nestjs/common';
import type { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

/** The changes the organization audit log records. */
export type OrgAuditAction =
  | 'role.assigned'
  | 'role.removed'
  | 'custom_role.created'
  | 'custom_role.updated'
  | 'custom_role.deleted'
  | 'custom_role.assigned'
  | 'builtin_role.updated'
  | 'builtin_role.reset'
  | 'primary_owner.transferred'
  | 'member_policies.updated'
  | 'message.moderated'
  | 'conversation.audited'
  // Closing, pausing and suspending are recorded by the database functions.
  | 'message_report.viewed'
  // Approving a post is recorded by the database function.
  | 'community.post_returned'
  | 'community.published'
  | 'community.unpublished'
  | 'classroom_defaults.updated'
  // Recorded by the database functions, with the change.
  | 'staff_assignments.updated'
  | 'staff_assignments.handed_over'
  | 'staff_assignments.default_lead'
  | 'staff_away.added'
  | 'staff_away.removed'
  | 'family_contact.updated'
  | 'channel.created'
  | 'channel.updated'
  | 'channel.archived'
  | 'channel.restored'
  | 'channel.deleted';

export type OrgAuditEventInput = {
  orgId: string;
  actorAccountId: string | null;
  action: OrgAuditAction;
  targetType?: string | null;
  targetId?: string | null;
  /** What changed: before and after values, names. Never secrets or message text. */
  details?: Record<string, unknown>;
};

/**
 * Appends one event to `org_audit_events`. Callers record after the change succeeds;
 * a failure to record fails the request, so a change is never left unrecorded.
 */
export async function recordOrgAuditEvent(
  supabase: ServiceClient,
  event: OrgAuditEventInput,
): Promise<void> {
  const { error } = await supabase.from('org_audit_events').insert({
    org_id: event.orgId,
    actor_account_id: event.actorAccountId,
    action: event.action,
    target_type: event.targetType ?? null,
    target_id: event.targetId ?? null,
    details: event.details ?? {},
  });
  if (error) throw new InternalServerErrorException('Could not record the change');
}
