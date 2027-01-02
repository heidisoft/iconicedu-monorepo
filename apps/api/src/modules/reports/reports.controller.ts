import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, Matches } from 'class-validator';
import {
  isReportId,
  REPORT_PRESETS,
  type ReportId,
  type ReportPreset,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { ReportsService } from './reports.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

class ReportQueryDto {
  @IsOptional() @IsIn(REPORT_PRESETS) range?: ReportPreset;
  /** First and last day, both included. */
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
}

type HeaderResponse = { setHeader(name: string, value: string): unknown };

function reportId(value: string): ReportId {
  if (!isReportId(value)) throw new NotFoundException('Unknown report');
  return value;
}

/** The admin reports; the service checks each one's permission. */
@Controller('orgs/:orgId/reports')
@UseGuards(AuthGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get(':report')
  @Header('Cache-Control', 'no-store')
  get(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('report') report: string,
    @Query() query: ReportQueryDto,
  ) {
    return this.reports.get(req.user.id, orgId, reportId(report), query);
  }

  @Get(':report/tables/:table/csv')
  @Header('Cache-Control', 'no-store')
  async csv(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('report') report: string,
    @Param('table') table: string,
    @Query() query: ReportQueryDto,
    @Res({ passthrough: true }) res: HeaderResponse,
  ) {
    const file = await this.reports.csv(
      req.user.id,
      orgId,
      reportId(report),
      table,
      query,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    return file.content;
  }
}
