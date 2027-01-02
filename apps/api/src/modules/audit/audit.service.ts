import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AUDIT_CATEGORIES,
  AUDIT_CATEGORY_LABELS,
  isAuditCategory,
  type ApiAuditAction,
  type AuditActorKind,
  type AuditCategory,
  type AuditEventVM,
  type AuditEventsPageVM,
  type AuditHistoryTarget,
  type AuditKeepYears,
  type AuditRetentionVM,
  isAuditKeepYears,
  type SignInActivityKind,
  type SignInActivityVM,
  type SignInActivityVMResponse,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { holdsPermissionOn } from '@iconicedu/api/lib/auth/team-access';
import { getRequestContext } from '@iconicedu/api/observability/request-context';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { scrubAuditValues } from './audit-scrub';
import { auditChanges, describeAuditEvent } from './audit-describe';

export { scrubAuditValues };

export const AUDIT_PAGE_SIZE = 50;
export const AUDIT_EXPORT_LIMIT = 5000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a writer passes; the request context fills in the rest. */
export type AuditRecordInput = {
  orgId: string | null;
  action: ApiAuditAction;
  actorAccountId: string | null;
  actorRole?: string | null;
  onBehalfOfAccountId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  familyId?: string | null;
  /** The people the change is about, who may see it in Your activity. */
  subjectAccountIds?: string[];
  reason?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /** Names, counts and ids. Never secrets, message text or notes about a child. */
  details?: Record<string, unknown>;
};

export type AuditListQuery = {
  category?: string | null;
  before?: string | null;
  actorAccountId?: string | null;
};

type Cursor = { occurredAt: string; id: string };

type EventRow = {
  id: string;
  occurred_at: Date;
  actor_kind: string;
  actor_account_id: string | null;
  actor_label: string | null;
  action: string;
  category: string;
  target_type: string | null;
  target_id: string | null;
  reason: string | null;
  before_values: unknown;
  after_values: unknown;
  details: Record<string, unknown> | null;
};

/** `before` is `<occurred_at>|<id>` from the previous page; anything else is refused. */
export function parseAuditCursor(value: string): Cursor {
  const [occurredAt = '', id = ''] = value.split('|');
  if (Number.isNaN(Date.parse(occurredAt)) || !UUID_PATTERN.test(id)) {
    throw new BadRequestException('Invalid cursor');
  }
  return { occurredAt: new Date(occurredAt).toISOString(), id: id.toLowerCase() };
}

function has(permissions: readonly OrgPermissionKey[], ...keys: OrgPermissionKey[]) {
  return keys.some((key) => permissions.includes(key));
}

/**
 * The organization log (`audit.view`): every category, except billing without
 * `billing.view`. Safeguarding events (who read whose messages) stay visible to
 * everyone with `audit.view`, so the people who review messages are overseen.
 */
export function orgLogCategories(
  permissions: readonly OrgPermissionKey[],
): AuditCategory[] {
  return AUDIT_CATEGORIES.filter(
    (category) => category !== 'billing' || has(permissions, 'billing.view'),
  );
}

/**
 * A record's History tab: what the reader's permissions already cover. Safeguarding
 * never appears in a history.
 */
export function historyCategories(
  permissions: readonly OrgPermissionKey[],
): AuditCategory[] {
  return AUDIT_CATEGORIES.filter((category) => {
    switch (category) {
      case 'safeguarding':
        return false;
      case 'billing':
        return has(permissions, 'billing.view');
      case 'access':
        return has(permissions, 'audit.view', 'roles.manage');
      case 'moderation':
        return has(permissions, 'audit.view', 'messages.moderate');
      case 'staffing':
        return has(permissions, 'audit.view', 'staff.assign', 'users.view');
      default:
        return true;
    }
  });
}

const HISTORY_PERMISSION: Record<AuditHistoryTarget, OrgPermissionKey> = {
  account: 'users.view',
  family: 'users.view',
  classroom: 'classrooms.view',
};

const SIGN_IN_LIMIT = 30;

/** Auth audit actions shown to the person, and what each one means. */
const SIGN_IN_ACTIONS: Record<string, { kind: SignInActivityKind; summary: string }> = {
  login: { kind: 'signed_in', summary: 'Signed in' },
  logout: { kind: 'signed_out', summary: 'Signed out' },
  user_recovery_requested: {
    kind: 'password_reset_requested',
    summary: 'Asked for a password reset',
  },
  user_updated_password: { kind: 'password_changed', summary: 'Changed the password' },
  user_modified: { kind: 'account_changed', summary: 'Changed sign-in details' },
  token_revoked: { kind: 'sessions_revoked', summary: 'Signed out a session' },
};

type SignInRow = {
  id: string;
  created_at: Date;
  ip_address: string | null;
  payload: { action?: string; traits?: { provider?: unknown } } | null;
};

export function toSignInActivity(row: SignInRow): SignInActivityVM {
  const meaning = SIGN_IN_ACTIONS[row.payload?.action ?? ''] ?? {
    kind: 'account_changed' as const,
    summary: 'Changed sign-in details',
  };
  const provider = row.payload?.traits?.provider;
  const method = typeof provider === 'string' && provider ? provider : null;
  return {
    id: row.id,
    kind: meaning.kind,
    summary:
      meaning.kind === 'signed_in' && method
        ? `${meaning.summary} with ${method}`
        : meaning.summary,
    method,
    ipAddress: row.ip_address?.trim() || null,
    occurredAt: row.created_at.toISOString(),
  };
}

/**
 * What a family's History tab lists: the family's own events, and changes to its
 * people's profiles (ADR-042 §8). Left out: contact details and addresses, which a team
 * that looks after the family may not see; family links, which have events of their own;
 * and the database's copy of an edit that staff made on the family page.
 */
function familyHistory(orgId: string, familyId: string): Prisma.Sql {
  return Prisma.sql`(
    e.target_id = ${familyId}
    or e.family_id = ${familyId}::uuid
    or (
      e.action like 'profile.%'
      and e.target_type in ('profiles', 'child_profiles', 'child_profile_grade_level')
      and (
        e.subject_account_ids && array(
          select unnest(array[fl.guardian_account_id, fl.child_account_id])
            from public.family_links fl
           where fl.org_id = ${orgId}::uuid and fl.family_id = ${familyId}::uuid
             and fl.deleted_at is null)
        or e.target_id in (
          select unnest(array[p.id::text, grade.id::text])
            from public.family_links fl
            join public.profiles p
              on p.org_id = fl.org_id and p.account_id = fl.child_account_id
             and p.kind = 'child'
            left join public.child_profile_grade_level grade
              on grade.org_id = p.org_id and grade.profile_id = p.id
           where fl.org_id = ${orgId}::uuid and fl.family_id = ${familyId}::uuid
             and fl.deleted_at is null))
      and not (e.actor_account_id is null and exists (
        select 1 from public.audit_events staff_edit
         where staff_edit.org_id = e.org_id
           and staff_edit.family_id = ${familyId}::uuid
           and staff_edit.action = 'family.person_updated'
           and staff_edit.occurred_at between e.occurred_at
               and e.occurred_at + interval '10 seconds'))))`;
}

function csvCell(value: string | null) {
  const text = value ?? '';
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records one change. Pass the transaction that makes the change, so the change
   * and its record commit together (ADR-031).
   */
  async record(input: AuditRecordInput, tx?: Prisma.TransactionClient): Promise<string> {
    const context = getRequestContext();
    const client = tx ?? this.prisma;
    const json = (value: Record<string, unknown> | null | undefined) =>
      value == null ? Prisma.DbNull : (scrubAuditValues(value) as Prisma.InputJsonObject);
    const row = await client.auditEvent.create({
      data: {
        orgId: input.orgId,
        actorKind: input.actorAccountId ? 'account' : 'system',
        actorAccountId: input.actorAccountId,
        actorRole: input.actorRole ?? null,
        onBehalfOfAccountId: input.onBehalfOfAccountId ?? null,
        action: input.action,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        familyId: input.familyId ?? null,
        subjectAccountIds: input.subjectAccountIds ?? [],
        reason: input.reason?.trim() || null,
        beforeValues: json(input.before),
        afterValues: json(input.after),
        details: scrubAuditValues(input.details ?? {}) as Prisma.InputJsonObject,
        source: context ? 'api' : 'job',
        requestId: context?.requestId ?? null,
      },
      select: { id: true },
    });
    this.logger.debug(`audit ${input.action} recorded as ${row.id}`);
    return row.id;
  }

  /** The organization audit log, newest first. */
  async listOrg(
    authUserId: string,
    orgId: string,
    query: AuditListQuery,
  ): Promise<AuditEventsPageVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes('audit.view')) {
      throw new ForbiddenException('Audit log permission required');
    }
    const categories = orgLogCategories(access.permissions);
    const where = [
      Prisma.sql`e.org_id = ${orgId}::uuid`,
      this.categoryFilter(categories, query.category),
    ];
    if (query.actorAccountId) {
      if (!UUID_PATTERN.test(query.actorAccountId)) {
        throw new BadRequestException('Invalid actor');
      }
      where.push(Prisma.sql`e.actor_account_id = ${query.actorAccountId}::uuid`);
    }
    return this.page(orgId, where, query.before, categories, null);
  }

  /** The audit log as CSV, for the same filters; the export is itself recorded. */
  async exportOrg(
    authUserId: string,
    orgId: string,
    query: AuditListQuery,
  ): Promise<string> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes('audit.view')) {
      throw new ForbiddenException('Audit log permission required');
    }
    const categories = orgLogCategories(access.permissions);
    const where = [
      Prisma.sql`e.org_id = ${orgId}::uuid`,
      this.categoryFilter(categories, query.category),
    ];
    const rows = await this.rows(where, null, AUDIT_EXPORT_LIMIT);
    const events = await this.toViewModels(orgId, rows, null);
    await this.record({
      orgId,
      action: 'audit.exported',
      actorAccountId: access.accountId,
      details: { category: query.category ?? null, rows: events.length },
    });
    const header = [
      'When',
      'Category',
      'What happened',
      'By',
      'Reason',
      'Record',
      'Record id',
    ];
    const lines = events.map((event) =>
      [
        event.createdAt,
        AUDIT_CATEGORY_LABELS[event.category],
        event.summary,
        event.actorName ?? (event.actorKind === 'account' ? 'Unknown' : 'System'),
        event.reason,
        event.targetType,
        event.targetId,
      ]
        .map(csvCell)
        .join(','),
    );
    return [header.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n';
  }

  /** A record's History tab, for anyone who may open the record. */
  async listHistory(
    authUserId: string,
    orgId: string,
    target: AuditHistoryTarget,
    targetId: string,
    query: AuditListQuery,
  ): Promise<AuditEventsPageVM> {
    if (!UUID_PATTERN.test(targetId)) throw new NotFoundException('Record not found');
    const access = await loadOrgAccess(authUserId, orgId);
    const permission = HISTORY_PERMISSION[target];
    // A classroom's or a family's, also through a team that looks after it (ADR-037).
    const mayOpen =
      target === 'classroom'
        ? await holdsPermissionOn(authUserId, access, permission, {
            classroomId: targetId,
          })
        : target === 'family'
          ? await holdsPermissionOn(authUserId, access, permission, {
              familyId: targetId,
            })
          : access.permissions.includes(permission);
    if (!mayOpen) {
      throw new ForbiddenException('You cannot open this record');
    }
    await this.assertInOrg(orgId, target, targetId);
    const categories = historyCategories(access.permissions);
    const about =
      target === 'account'
        ? Prisma.sql`(
            e.target_id = ${targetId}
            or ${targetId}::uuid = any(e.subject_account_ids)
            or e.family_id in (
              select fl.family_id from public.family_links fl
               where fl.org_id = ${orgId}::uuid and fl.deleted_at is null
                 and (fl.guardian_account_id = ${targetId}::uuid
                      or fl.child_account_id = ${targetId}::uuid)))`
        : target === 'family'
          ? familyHistory(orgId, targetId)
          : Prisma.sql`e.target_id = ${targetId}`;
    const where = [
      Prisma.sql`e.org_id = ${orgId}::uuid`,
      Prisma.sql`a.record_history`,
      this.categoryFilter(categories, query.category),
      about,
    ];
    return this.page(orgId, where, query.before, categories, null);
  }

  /**
   * Your activity: what the caller did, and what was done to them, their children or
   * their family, where the action may be shown to the people it is about.
   */
  async listMine(
    authUserId: string,
    orgId: string,
    query: AuditListQuery,
  ): Promise<AuditEventsPageVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    const me = access.accountId;
    const categories = AUDIT_CATEGORIES.filter((category) => category !== 'safeguarding');
    const where = [
      Prisma.sql`e.org_id = ${orgId}::uuid`,
      this.categoryFilter([...AUDIT_CATEGORIES], query.category),
      Prisma.sql`(
        e.actor_account_id = ${me}::uuid
        or (a.visible_to_subjects and a.category <> 'safeguarding' and (
          ${me}::uuid = any(e.subject_account_ids)
          or e.subject_account_ids && array(
            select fl.child_account_id from public.family_links fl
             where fl.org_id = ${orgId}::uuid and fl.deleted_at is null
               and fl.guardian_account_id = ${me}::uuid)
          or e.family_id in (
            select fl.family_id from public.family_links fl
             where fl.org_id = ${orgId}::uuid and fl.deleted_at is null
               and fl.guardian_account_id = ${me}::uuid))))`,
    ];
    return this.page(orgId, where, query.before, categories, me);
  }

  /**
   * Your sign-ins, from Supabase Auth's own audit log (ADR-031 §4). Auth keeps it per
   * person, not per organization, so this needs only membership of the organization
   * the screen is in. Projects that keep Auth's audit log out of the database get an
   * empty, unavailable list rather than an error.
   */
  async listMySignIns(
    authUserId: string,
    orgId: string,
  ): Promise<SignInActivityVMResponse> {
    await loadOrgAccess(authUserId, orgId);
    try {
      const rows = await this.prisma.$queryRaw<SignInRow[]>`
        select id, created_at, ip_address, payload::jsonb as payload
          from auth.audit_log_entries
         where payload->>'actor_id' = ${authUserId}
           and payload->>'action' = any(${Object.keys(SIGN_IN_ACTIONS)}::text[])
         order by created_at desc
         limit ${SIGN_IN_LIMIT}`;
      return { available: true, events: rows.map(toSignInActivity) };
    } catch (error) {
      this.logger.warn(
        `Auth audit log unavailable: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      return { available: false, events: [] };
    }
  }

  /** How long the organization keeps its log (`audit.view`). */
  async getRetention(authUserId: string, orgId: string): Promise<AuditRetentionVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes('audit.view')) {
      throw new ForbiddenException('Audit log permission required');
    }
    const row = await this.prisma.orgAuditSetting.findUnique({ where: { orgId } });
    return {
      keepYears: isAuditKeepYears(row?.keepYears) ? row.keepYears : null,
      canEdit: access.permissions.includes('settings.general'),
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  /**
   * Keeps the log longer, or back to the minimums. Needs `audit.view` and
   * `settings.general`. The minimums always apply; this can only add to them.
   */
  async setRetention(
    authUserId: string,
    orgId: string,
    keepYears: unknown,
  ): Promise<AuditRetentionVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (
      !access.permissions.includes('audit.view') ||
      !access.permissions.includes('settings.general')
    ) {
      throw new ForbiddenException('Audit log and general settings permissions required');
    }
    if (keepYears !== null && !isAuditKeepYears(keepYears)) {
      throw new BadRequestException(
        'Keep the log for 7, 10 or 15 years, or the minimums',
      );
    }
    const next = keepYears as AuditKeepYears | null;
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.orgAuditSetting.findUnique({ where: { orgId } });
      const before = current?.keepYears ?? null;
      if (before === next) return;
      await tx.orgAuditSetting.upsert({
        where: { orgId },
        create: { orgId, keepYears: next, updatedByAccountId: access.accountId },
        update: {
          keepYears: next,
          updatedAt: new Date(),
          updatedByAccountId: access.accountId,
        },
      });
      await this.record(
        {
          orgId,
          action: 'audit.retention_changed',
          actorAccountId: access.accountId,
          targetType: 'organization',
          targetId: orgId,
          before: { keepYears: before },
          after: { keepYears: next },
        },
        tx,
      );
    });
    return this.getRetention(authUserId, orgId);
  }

  private categoryFilter(allowed: AuditCategory[], requested?: string | null) {
    if (requested) {
      if (!isAuditCategory(requested) || !allowed.includes(requested)) {
        throw new BadRequestException('Unknown category');
      }
      return Prisma.sql`a.category = ${requested}`;
    }
    return Prisma.sql`a.category = any(${allowed}::text[])`;
  }

  private async assertInOrg(orgId: string, target: AuditHistoryTarget, id: string) {
    const rows =
      target === 'account'
        ? await this.prisma.$queryRaw<unknown[]>`
            select 1 from public.accounts where id = ${id}::uuid and org_id = ${orgId}::uuid`
        : target === 'family'
          ? await this.prisma.$queryRaw<unknown[]>`
              select 1 from public.families where id = ${id}::uuid and org_id = ${orgId}::uuid`
          : await this.prisma.$queryRaw<unknown[]>`
              select 1 from public.learning_spaces where id = ${id}::uuid and org_id = ${orgId}::uuid`;
    if (!rows.length) throw new NotFoundException('Record not found');
  }

  private async page(
    orgId: string,
    where: Prisma.Sql[],
    before: string | null | undefined,
    categories: AuditCategory[],
    me: string | null,
  ): Promise<AuditEventsPageVM> {
    const cursor = before ? parseAuditCursor(before) : null;
    const rows = await this.rows(where, cursor, AUDIT_PAGE_SIZE + 1);
    const pageRows = rows.slice(0, AUDIT_PAGE_SIZE);
    const last = pageRows.at(-1);
    return {
      events: await this.toViewModels(orgId, pageRows, me),
      nextCursor:
        rows.length > AUDIT_PAGE_SIZE && last
          ? `${last.occurred_at.toISOString()}|${last.id}`
          : null,
      categories,
    };
  }

  private rows(where: Prisma.Sql[], cursor: Cursor | null, limit: number) {
    const conditions = cursor
      ? [
          ...where,
          Prisma.sql`(e.occurred_at, e.id) < (${cursor.occurredAt}::timestamptz, ${cursor.id}::uuid)`,
        ]
      : where;
    return this.prisma.$queryRaw<EventRow[]>`
      select e.id, e.occurred_at, e.actor_kind, e.actor_account_id, e.actor_label, e.action,
             a.category, e.target_type, e.target_id, e.reason, e.before_values,
             e.after_values, e.details
        from public.audit_events e
        join public.audit_actions a on a.action = e.action
       where ${Prisma.join(conditions, ' and ')}
       order by e.occurred_at desc, e.id desc
       limit ${limit}`;
  }

  private async toViewModels(
    orgId: string,
    rows: EventRow[],
    me: string | null,
  ): Promise<AuditEventVM[]> {
    const accountIds = [
      ...new Set(
        rows
          .filter((row) => row.target_type === 'account' && row.target_id)
          .map((row) => row.target_id as string)
          .filter((id) => UUID_PATTERN.test(id)),
      ),
    ];
    const names = new Map<string, string>();
    if (accountIds.length) {
      const profiles = await this.prisma.$queryRaw<
        Array<{ account_id: string; display_name: string | null }>
      >`
        select distinct on (account_id) account_id, display_name
          from public.profiles
         where org_id = ${orgId}::uuid and account_id = any(${accountIds}::uuid[])
           and deleted_at is null
         order by account_id, created_at`;
      profiles.forEach((profile) => {
        const name = profile.display_name?.trim();
        if (name) names.set(profile.account_id, name);
      });
    }
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      category: isAuditCategory(row.category) ? row.category : 'access',
      summary: describeAuditEvent(row, names),
      actorKind: row.actor_kind as AuditActorKind,
      actorName: me && row.actor_account_id === me ? 'You' : row.actor_label,
      targetType: row.target_type,
      targetId: row.target_id,
      reason: row.reason,
      changes: auditChanges(row.before_values, row.after_values),
      details: row.details ?? {},
      createdAt: row.occurred_at.toISOString(),
    }));
  }
}
