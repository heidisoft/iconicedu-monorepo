import { Prisma } from '@prisma/client';
import { getRequestContext } from '@iconicedu/api/observability/request-context';
import { scrubAuditValues } from './audit.service';

/**
 * Billing writes straight into `audit_events` (ADR-031 §5). Billing code keeps its
 * own vocabulary (`actorKind` staff/guardian/tutor/system/stripe, a bare action
 * name, a reason, a request source and before/after values); this module maps it
 * to the shared columns and back, so billing screens keep their shape.
 */

export const BILLING_ACTION_PREFIX = 'billing.';

/** `past_due_decision` → `billing.past_due_decision`. */
export function billingAction(action: string) {
  return action.startsWith(BILLING_ACTION_PREFIX)
    ? action
    : `${BILLING_ACTION_PREFIX}${action}`;
}

export type BillingActorKind = 'staff' | 'guardian' | 'tutor' | 'system' | 'stripe';

export type BillingAuditInput = {
  orgId: string;
  actorKind: BillingActorKind | (string & {});
  actorId?: string | null;
  action: string;
  targetId: string;
  reason: string;
  requestSource: string;
  beforeValues?: Prisma.InputJsonValue | null;
  afterValues?: Prisma.InputJsonValue | null;
};

type AuditWriter = { auditEvent: Pick<Prisma.TransactionClient['auditEvent'], 'create'> };

function json(value: Prisma.InputJsonValue | null | undefined) {
  return value == null
    ? Prisma.DbNull
    : (scrubAuditValues(value) as Prisma.InputJsonValue);
}

/**
 * Records a billing change. Pass the transaction that makes the change, so the
 * change and its record commit together. Returns the event id and time.
 */
export async function recordBillingAudit(
  client: AuditWriter,
  input: BillingAuditInput,
): Promise<{ id: string; createdAt: Date }> {
  const context = getRequestContext();
  const provider = input.actorKind === 'stripe';
  const person = ['staff', 'guardian', 'tutor'].includes(input.actorKind);
  const row = await client.auditEvent.create({
    data: {
      orgId: input.orgId,
      actorKind: provider ? 'provider' : input.actorId && person ? 'account' : 'system',
      actorAccountId: input.actorId ?? null,
      actorRole: person ? input.actorKind : null,
      action: billingAction(input.action),
      targetType: 'billing_record',
      targetId: input.targetId,
      reason: input.reason,
      beforeValues: json(input.beforeValues),
      afterValues: json(input.afterValues),
      details: { requestSource: input.requestSource },
      source: provider ? 'webhook' : context ? 'api' : 'job',
      requestId: context?.requestId ?? null,
    },
    select: { id: true, occurredAt: true },
  });
  return { id: row.id, createdAt: row.occurredAt };
}

/** What billing screens show: the shape `billing_audit_events` had. */
export type BillingAuditRow = {
  id: string;
  orgId: string;
  actorKind: string;
  actorId: string | null;
  action: string;
  targetId: string;
  reason: string;
  requestSource: string;
  beforeValues: Prisma.JsonValue;
  afterValues: Prisma.JsonValue;
  createdAt: Date;
};

export function toBillingAuditRow(event: {
  id: string;
  orgId: string | null;
  actorKind: string;
  actorAccountId: string | null;
  actorRole: string | null;
  action: string;
  targetId: string | null;
  reason: string | null;
  details: Prisma.JsonValue;
  beforeValues: Prisma.JsonValue | null;
  afterValues: Prisma.JsonValue | null;
  occurredAt: Date;
}): BillingAuditRow {
  const details = (event.details ?? {}) as { requestSource?: string };
  return {
    id: event.id,
    orgId: event.orgId ?? '',
    actorKind: event.actorRole ?? (event.actorKind === 'provider' ? 'stripe' : 'system'),
    actorId: event.actorAccountId,
    action: event.action.startsWith(BILLING_ACTION_PREFIX)
      ? event.action.slice(BILLING_ACTION_PREFIX.length)
      : event.action,
    targetId: event.targetId ?? '',
    reason: event.reason ?? '',
    requestSource: details.requestSource ?? 'api',
    beforeValues: event.beforeValues ?? {},
    afterValues: event.afterValues ?? {},
    createdAt: event.occurredAt,
  };
}
