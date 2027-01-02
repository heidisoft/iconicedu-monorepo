import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type {
  ApproveTutorPayoutPayload,
  CoverUpAction,
  MarginReportGroup,
  PublishPayTimingOverridePayload,
  RecordTutorPayoutPayload,
  ResolveCoverUpPayload,
  TutorPayoutMethod,
  TutorPayTiming,
  VoidTutorPayoutPayload,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { TutorEarningsService } from './tutor-earnings.service';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class OptionalMonthQuery {
  @IsOptional() @Matches(MONTH) month?: string;
}

class MonthQuery {
  @Matches(MONTH) month!: string;
}

class MarginQuery extends MonthQuery {
  @IsOptional() @IsIn(['tutor', 'subject', 'classroom']) groupBy?: MarginReportGroup;
}

class CoverUpsQuery {
  @IsOptional()
  @IsIn(['open', 'owed', 'scheduled', 'confirmed', 'credited', 'cancelled'])
  status?: string;
}

class ReasonDto {
  @IsString() @Length(1, 1000) @Matches(/\S/) reason!: string;
}

class ResolveCoverUpDto extends ReasonDto implements ResolveCoverUpPayload {
  @IsIn(['schedule', 'confirm', 'credit']) action!: CoverUpAction;
  @IsOptional() @IsUUID() coveringTutorProfileId?: string;
  @IsOptional() @IsISO8601() scheduledFor?: string;
  @IsOptional() @Matches(DATE) deadline?: string;
}

class RecordPayoutDto implements RecordTutorPayoutPayload {
  @IsUUID() tutorProfileId!: string;
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsInt() @Min(1) @Max(1_000_000_000) amountMinor!: number;
  @Matches(DATE) paidOn!: string;
  @IsIn(['bank_transfer', 'cash', 'cheque', 'payroll', 'other'])
  method!: TutorPayoutMethod;
  @IsOptional() @IsString() @Length(1, 200) reference?: string;
  @IsOptional() @Matches(MONTH) periodMonth?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class ApprovePayoutDto implements ApproveTutorPayoutPayload {
  @IsUUID() tutorProfileId!: string;
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @Matches(MONTH) month!: string;
  @Matches(/^[0-9a-f]{64}$/) fingerprint!: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class PayoutReplacementDto implements Omit<RecordTutorPayoutPayload, 'tutorProfileId'> {
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsInt() @Min(1) @Max(1_000_000_000) amountMinor!: number;
  @Matches(DATE) paidOn!: string;
  @IsIn(['bank_transfer', 'cash', 'cheque', 'payroll', 'other'])
  method!: TutorPayoutMethod;
  @IsOptional() @IsString() @Length(1, 200) reference?: string;
  @IsOptional() @Matches(MONTH) periodMonth?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class VoidPayoutDto extends ReasonDto implements VoidTutorPayoutPayload {
  @IsOptional()
  @ValidateNested()
  @Type(() => PayoutReplacementDto)
  replacement?: PayoutReplacementDto;
}

class PayTimingOverrideDto extends ReasonDto implements PublishPayTimingOverridePayload {
  @IsIn(['tutor', 'classroom']) scope!: 'tutor' | 'classroom';
  @ValidateIf((dto: PayTimingOverrideDto) => dto.scope === 'tutor')
  @IsUUID()
  tutorProfileId?: string;
  @ValidateIf((dto: PayTimingOverrideDto) => dto.scope === 'classroom')
  @IsUUID()
  classroomId?: string;
  @IsIn(['on_delivery', 'on_collection']) payTiming!: TutorPayTiming;
  @Matches(DATE) effectiveFrom!: string;
}

/** The signed-in tutor's own earnings (TASK-031, REQ-020). */
@Controller('billing/:orgId/tutor-earnings/me')
@UseGuards(AuthGuard)
export class MyTutorEarningsController {
  constructor(private readonly earnings: TutorEarningsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  mine(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: OptionalMonthQuery,
  ) {
    return this.earnings.myEarnings(req.user.id, orgId, query.month);
  }
}

/** Staff: tutor earnings, margins, payroll CSV, payouts, cover-ups and pay timing. */
@Controller('billing/:orgId/tutor-earnings')
@UseGuards(AuthGuard)
export class StaffTutorEarningsController {
  constructor(private readonly earnings: TutorEarningsService) {}

  @Get('report')
  @Header('Cache-Control', 'no-store')
  report(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: MonthQuery,
  ) {
    return this.earnings.report(req.user.id, orgId, query.month);
  }

  /** One tutor's earnings, for the role or a team that looks after the tutor (ADR-037). */
  @Get('tutors/:tutorProfileId')
  @Header('Cache-Control', 'no-store')
  tutor(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Query() query: OptionalMonthQuery,
  ) {
    return this.earnings.tutorEarnings(req.user.id, orgId, tutorProfileId, query.month);
  }

  @Get('report/export')
  @Header('Cache-Control', 'no-store')
  exportPayroll(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: MonthQuery,
  ) {
    return this.earnings.exportPayroll(req.user.id, orgId, query.month);
  }

  @Get('margins')
  @Header('Cache-Control', 'no-store')
  margins(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: MarginQuery,
  ) {
    return this.earnings.marginReport(
      req.user.id,
      orgId,
      query.month,
      query.groupBy ?? 'tutor',
    );
  }

  @Get('payouts')
  @Header('Cache-Control', 'no-store')
  payouts(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: OptionalMonthQuery,
  ) {
    return this.earnings.listPayouts(req.user.id, orgId, query.month);
  }

  @Post('payouts')
  @Header('Cache-Control', 'no-store')
  recordPayout(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: RecordPayoutDto,
  ) {
    return this.earnings.recordPayout(req.user.id, orgId, body);
  }

  /** ADR-044: each tutor's month as staff check it before paying. */
  @Get('payout-reviews')
  @Header('Cache-Control', 'no-store')
  payoutReviews(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: MonthQuery,
  ) {
    return this.earnings.payoutReviews(req.user.id, orgId, query.month);
  }

  @Post('payout-reviews')
  @Header('Cache-Control', 'no-store')
  approvePayout(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: ApprovePayoutDto,
  ) {
    return this.earnings.approvePayout(req.user.id, orgId, body);
  }

  /** TASK-031: void a payout recorded in error, optionally with its correction. */
  @Post('payouts/:payoutId/void')
  @Header('Cache-Control', 'no-store')
  voidPayout(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() body: VoidPayoutDto,
  ) {
    return this.earnings.voidPayout(req.user.id, orgId, payoutId, body);
  }

  @Get('cover-ups')
  @Header('Cache-Control', 'no-store')
  coverUps(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: CoverUpsQuery,
  ) {
    return this.earnings.listCoverUps(req.user.id, orgId, query.status);
  }

  @Post('cover-ups/:coverUpId/resolve')
  @Header('Cache-Control', 'no-store')
  resolveCoverUp(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('coverUpId', ParseUUIDPipe) coverUpId: string,
    @Body() body: ResolveCoverUpDto,
  ) {
    return this.earnings.resolveCoverUp(req.user.id, orgId, coverUpId, body);
  }

  @Get('pay-timing')
  @Header('Cache-Control', 'no-store')
  payTiming(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.earnings.listPayTimingOverrides(req.user.id, orgId);
  }

  @Post('pay-timing')
  @Header('Cache-Control', 'no-store')
  publishPayTiming(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PayTimingOverrideDto,
  ) {
    return this.earnings.publishPayTimingOverride(req.user.id, orgId, body);
  }
}
