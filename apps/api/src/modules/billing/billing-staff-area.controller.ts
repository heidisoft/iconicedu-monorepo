import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import type { BillingReportKind, StaffFamilyFilter } from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { toCsv } from './billing-staff-area';
import { BillingStaffAreaService } from './billing-staff-area.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REPORTS: BillingReportKind[] = [
  'collected',
  'refunds',
  'unpaid_by_age',
  'unused_credit',
  'revenue_margin',
];
const FILTERS: StaffFamilyFilter[] = [
  'top_up_due',
  'past_due',
  'refund_requested',
  'disputed',
  'reconciliation_needed',
];

class RangeQuery {
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
}

class PaymentsQuery extends RangeQuery {
  @IsOptional() @IsUUID() familyId?: string;
}

class MonthQuery {
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
}

class FamilySearchQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(FILTERS) filter?: StaffFamilyFilter;
}

function reportKind(value: string): BillingReportKind {
  if (!(REPORTS as string[]).includes(value))
    throw new BadRequestException('Unknown report');
  return value as BillingReportKind;
}

type HeaderResponse = { setHeader(name: string, value: string): unknown };

class ResendDto {
  @IsString() @Length(8, 120) @Matches(/^[\w:.-]+$/) operationKey!: string;
}

/**
 * The staff billing area (§1.3, TASK-019, TASK-024, TASK-035). Every route
 * needs the organization's billing permission (checked in the service).
 */
@Controller('billing/:orgId')
@UseGuards(AuthGuard)
export class BillingStaffAreaController {
  constructor(private readonly area: BillingStaffAreaService) {}

  @Get('overview')
  @Header('Cache-Control', 'no-store')
  overview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.area.overview(req.user.id, orgId);
  }

  @Get('payments-received')
  @Header('Cache-Control', 'no-store')
  paymentsReceived(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: PaymentsQuery,
  ) {
    return this.area.paymentsReceived(req.user.id, orgId, query);
  }

  @Get('payouts')
  @Header('Cache-Control', 'no-store')
  payouts(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: MonthQuery,
  ) {
    return this.area.payouts(req.user.id, orgId, query.month);
  }

  @Get('staff-families')
  @Header('Cache-Control', 'no-store')
  searchFamilies(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: FamilySearchQuery,
  ) {
    return this.area.searchFamilies(req.user.id, orgId, query);
  }

  @Get('staff-families/:familyId')
  @Header('Cache-Control', 'no-store')
  familyDetail(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.area.familyDetail(req.user.id, orgId, familyId);
  }

  @Get('exception-queue')
  @Header('Cache-Control', 'no-store')
  exceptionQueue(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.area.exceptionQueue(req.user.id, orgId);
  }

  @Get('reports/:report')
  @Header('Cache-Control', 'no-store')
  report(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('report') report: string,
    @Query() query: RangeQuery,
  ) {
    return this.area.report(req.user.id, orgId, reportKind(report), query);
  }

  @Get('reports/:report/csv')
  @Header('Cache-Control', 'no-store')
  async reportCsv(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('report') kind: string,
    @Query() query: RangeQuery,
    @Res({ passthrough: true }) res: HeaderResponse,
  ) {
    const report = await this.area.report(req.user.id, orgId, reportKind(kind), query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${report.report}-${report.from}-to-${report.to}.csv"`,
    );
    return toCsv(report.columns, report.rows);
  }

  /** TASK-009: a top-up, bill or credit note as a PDF. */
  @Get('documents/:documentId/pdf')
  @Header('Cache-Control', 'no-store')
  async documentPdf(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    const file = await this.area.documentPdf(req.user.id, orgId, documentId);
    return new StreamableFile(file.content, {
      type: 'application/pdf',
      disposition: `attachment; filename="${file.fileName}"`,
    });
  }

  /** TASK-009: send the family's notice for an issued document again. */
  @Post('documents/:documentId/resend')
  resend(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() body: ResendDto,
  ) {
    return this.area.resendDocument(req.user.id, orgId, documentId, body.operationKey);
  }
}
