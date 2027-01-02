import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsISO8601, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  BILLING_ACTION_PREFIX,
  billingAction,
  toBillingAuditRow,
} from '@iconicedu/api/modules/audit/billing-audit';
import { requireBillingStaff } from './require-billing-staff';

class BillingAuditQuery {
  @IsOptional() @IsUUID() familyId?: string;
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsUUID() targetId?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) action?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  before?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) offset?: number;
}

/** Quote every cell and neutralize spreadsheet formula prefixes in user-entered text. */
function csvCell(value: string | null) {
  const text = value ?? '';
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

@Controller('billing/:orgId/audit')
@UseGuards(AuthGuard)
export class BillingAuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('export')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="billing-audit.csv"')
  async exportPage(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: BillingAuditQuery,
  ) {
    const { events } = await this.list(req, orgId, query);
    const rows = events.map((event) =>
      [
        event.id,
        event.createdAt.toISOString(),
        event.actorKind,
        event.actorId,
        event.action,
        event.targetId,
        event.reason,
        event.requestSource,
        JSON.stringify(event.beforeValues),
        JSON.stringify(event.afterValues),
      ]
        .map(csvCell)
        .join(','),
    );
    return (
      [
        'id,created_at,actor_kind,actor_id,action,target_id,reason,request_source,before_values,after_values',
        ...rows,
      ].join('\r\n') + '\r\n'
    );
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: BillingAuditQuery,
  ) {
    await requireBillingStaff(req.user.id, orgId, 'billing.view');
    const from = query.from ? new Date(query.from) : undefined;
    const before = query.before ? new Date(query.before) : undefined;
    if (from && before && from >= before) {
      throw new BadRequestException('The start must precede the end of the audit range');
    }
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    const accounts = query.familyId
      ? await this.prisma.familyBillingAccount.findMany({
          where: { orgId, familyId: query.familyId },
          select: { id: true },
        })
      : undefined;
    if (accounts?.length === 0) return { events: [], nextOffset: null };
    const events = await this.prisma.auditEvent.findMany({
      where: {
        orgId,
        action: query.action
          ? billingAction(query.action)
          : { startsWith: BILLING_ACTION_PREFIX },
        actorAccountId: query.actorId,
        targetId: query.targetId,
        occurredAt: { gte: from, lt: before },
        ...(accounts && {
          OR: accounts.map(({ id }) => ({
            afterValues: { path: ['billingAccountId'], equals: id },
          })),
        }),
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }],
      skip: offset,
      take: limit + 1,
    });
    return {
      events: events.slice(0, limit).map(toBillingAuditRow),
      nextOffset:
        events.length > limit && offset + limit <= 10000 ? offset + limit : null,
    };
  }
}
