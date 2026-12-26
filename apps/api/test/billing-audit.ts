import { Prisma } from '@prisma/client';
import {
  BILLING_ACTION_PREFIX,
  billingAction,
  toBillingAuditRow,
  type BillingAuditRow,
} from '@iconicedu/api/modules/audit/billing-audit';

/**
 * Billing records live in `audit_events` (ADR-031). These helpers let billing specs
 * keep reading and asserting them in billing's own vocabulary (`actorKind`,
 * `actorId`, a bare `action`, `requestSource`, `createdAt`).
 */

type LegacyWhere = Record<string, unknown>;
type LegacyArgs = {
  where?: LegacyWhere;
  orderBy?: unknown;
  select?: Record<string, boolean>;
  take?: number;
};
type AuditReader = {
  auditEvent: {
    findMany(args: object): Promise<unknown[]>;
    count(args: object): Promise<number>;
  };
};

function mapAction(value: unknown): unknown {
  if (typeof value === 'string') return billingAction(value);
  if (value && typeof value === 'object') {
    const filter = value as Record<string, unknown>;
    if (Array.isArray(filter.in)) return { in: filter.in.map((a) => billingAction(a)) };
    if (Array.isArray(filter.notIn))
      return {
        notIn: filter.notIn.map((a) => billingAction(a)),
        startsWith: BILLING_ACTION_PREFIX,
      };
    if (typeof filter.startsWith === 'string')
      return { startsWith: billingAction(filter.startsWith) };
    if (typeof filter.not === 'string')
      return { not: billingAction(filter.not), startsWith: BILLING_ACTION_PREFIX };
  }
  return value;
}

const FIELD: Record<string, string> = {
  actorId: 'actorAccountId',
  createdAt: 'occurredAt',
};

function mapWhere(where: LegacyWhere = {}): LegacyWhere {
  const mapped: LegacyWhere = {};
  for (const [key, value] of Object.entries(where)) {
    if (key === 'action') mapped.action = mapAction(value);
    else if (key === 'actorKind') mapped.actorRole = value;
    else if (key === 'OR' || key === 'AND')
      mapped[key] = (value as LegacyWhere[]).map((item) => mapWhere(item));
    else mapped[FIELD[key] ?? key] = value;
  }
  if (!('action' in mapped)) mapped.action = { startsWith: BILLING_ACTION_PREFIX };
  return mapped;
}

function mapOrderBy(orderBy: unknown): unknown {
  if (Array.isArray(orderBy)) return orderBy.map(mapOrderBy);
  if (orderBy && typeof orderBy === 'object')
    return Object.fromEntries(
      Object.entries(orderBy).map(([key, value]) => [FIELD[key] ?? key, value]),
    );
  return orderBy;
}

function pick(row: BillingAuditRow, select?: Record<string, boolean>) {
  if (!select) return row;
  return Object.fromEntries(
    Object.entries(row).filter(([key]) => select[key]),
  ) as Partial<BillingAuditRow>;
}

/** Reads billing records from `audit_events` in the shape `billing_audit_events` had. */
export function billingAudit(client: AuditReader) {
  const findMany = async (args: LegacyArgs = {}) => {
    const rows = (await client.auditEvent.findMany({
      where: mapWhere(args.where),
      ...(args.orderBy ? { orderBy: mapOrderBy(args.orderBy) } : {}),
      ...(args.take ? { take: args.take } : {}),
    })) as Parameters<typeof toBillingAuditRow>[0][];
    return rows.map((row) =>
      pick(toBillingAuditRow(row), args.select),
    ) as BillingAuditRow[];
  };
  return {
    findMany,
    findFirst: async (args: LegacyArgs = {}) =>
      (await findMany({ ...args, take: 1 }))[0] ?? null,
    findFirstOrThrow: async (args: LegacyArgs = {}) => {
      const [row] = await findMany({ ...args, take: 1 });
      if (!row) throw new Error('No billing audit record matched');
      return row;
    },
    count: (args: LegacyArgs = {}) =>
      client.auditEvent.count({ where: mapWhere(args.where) }),
  };
}

function legacyJson(value: unknown) {
  return value === Prisma.DbNull || value === Prisma.JsonNull ? null : value;
}

/**
 * A fake `auditEvent` delegate for unit specs. `recorded` sees each billing record
 * as `{ data }` in billing's vocabulary, the way `billingAuditEvent.create` did.
 */
export function fakeBillingAuditWriter(recorded: jest.Mock = jest.fn()) {
  return {
    recorded,
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const details = (data.details ?? {}) as { requestSource?: string };
      await recorded({
        data: {
          orgId: data.orgId,
          actorKind:
            (data.actorRole as string | null) ??
            (data.actorKind === 'provider' ? 'stripe' : 'system'),
          actorId: data.actorAccountId ?? null,
          action: String(data.action).slice(BILLING_ACTION_PREFIX.length),
          targetId: data.targetId,
          reason: data.reason,
          requestSource: details.requestSource,
          beforeValues: legacyJson(data.beforeValues),
          afterValues: legacyJson(data.afterValues),
        },
      });
      return { id: 'audit-event-id', occurredAt: new Date('2026-01-01T00:00:00.000Z') };
    }),
  };
}
