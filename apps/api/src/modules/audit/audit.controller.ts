import {
  Controller,
  Body,
  Get,
  Header,
  NotFoundException,
  Param,
  Put,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { AUDIT_KEEP_YEARS, isAuditHistoryTarget } from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { AuditService } from './audit.service';

class AuditListQueryDto {
  @IsOptional() @Matches(/^[a-z_]{1,40}$/) category?: string;
  @IsOptional() @Matches(/^[^|]{1,40}\|[0-9a-fA-F-]{36}$/) before?: string;
  @IsOptional() @IsUUID() actorAccountId?: string;
}

class AuditRetentionBodyDto {
  @IsOptional() @IsIn([...AUDIT_KEEP_YEARS, null]) keepYears?: number | null;
}

/** The audit log (ADR-031). */
@Controller('audit/:orgId')
@UseGuards(AuthGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  /** The organization's log (`audit.view`). */
  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: AuditListQueryDto,
  ) {
    return this.audit.listOrg(req.user.id, orgId, query);
  }

  @Get('export')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="audit-log.csv"')
  export(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: AuditListQueryDto,
  ) {
    return this.audit.exportOrg(req.user.id, orgId, query);
  }

  /** How long the organization keeps its log. */
  @Get('retention')
  @Header('Cache-Control', 'no-store')
  retention(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.audit.getRetention(req.user.id, orgId);
  }

  @Put('retention')
  setRetention(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: AuditRetentionBodyDto,
  ) {
    return this.audit.setRetention(req.user.id, orgId, body.keepYears ?? null);
  }

  /** Your sign-ins, from Supabase Auth's audit log. */
  @Get('me/sign-ins')
  @Header('Cache-Control', 'no-store')
  mySignIns(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.audit.listMySignIns(req.user.id, orgId);
  }

  /** Your activity: anyone in the organization, about themselves. */
  @Get('me')
  @Header('Cache-Control', 'no-store')
  mine(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: AuditListQueryDto,
  ) {
    return this.audit.listMine(req.user.id, orgId, query);
  }

  /** A record's History tab, for anyone who may open the record. */
  @Get('history/:target/:targetId')
  @Header('Cache-Control', 'no-store')
  history(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('target') target: string,
    @Param('targetId', ParseUUIDPipe) targetId: string,
    @Query() query: AuditListQueryDto,
  ) {
    if (!isAuditHistoryTarget(target))
      throw new NotFoundException('No history for this record');
    return this.audit.listHistory(req.user.id, orgId, target, targetId, query);
  }
}
