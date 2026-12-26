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
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { CreditRefundsService } from './credit-refunds.service';

class RequestRefundDto {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsInt() @Min(1) amountMinor!: number;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

class StaffRefundDto extends RequestRefundDto {
  @IsUUID() familyId!: string;
  /** ADR-035: return the card fee with a whole payment's refund (default true). */
  @IsOptional() @IsBoolean() includeCardFee?: boolean;
  @IsString() @MinLength(3) @MaxLength(1000) declare reason: string;
}

class DecisionDto {
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

class RejectDto {
  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}

class ManualPayoutDto {
  @IsString() @MinLength(2) @MaxLength(200) reference!: string;
}

class RefundListQuery {
  @IsOptional()
  @IsIn(['requested', 'approved', 'rejected', 'cancelled', 'completed'])
  status?: string;
}

/** Families ask for unused credit back (REQ-010, TASK-012). */
@Controller('billing/:orgId/families/:familyId/refund-requests')
@UseGuards(AuthGuard)
export class FamilyRefundsController {
  constructor(private readonly refunds: CreditRefundsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.refunds.listForFamily(req.user.id, orgId, familyId);
  }

  @Post()
  request(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: RequestRefundDto,
  ) {
    return this.refunds.requestByGuardian(req.user.id, orgId, familyId, body);
  }

  @Post(':requestId/cancel')
  cancel(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.refunds.cancelByGuardian(req.user.id, orgId, familyId, requestId);
  }
}

/** Billing staff approve, reject, send and pay out refunds (SEC-002). */
@Controller('billing/:orgId/refunds')
@UseGuards(AuthGuard)
export class StaffRefundsController {
  constructor(private readonly refunds: CreditRefundsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: RefundListQuery,
  ) {
    return this.refunds.list(req.user.id, orgId, query.status);
  }

  @Post()
  refund(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: StaffRefundDto,
  ) {
    return this.refunds.refundByStaff(req.user.id, orgId, body);
  }

  @Post(':requestId/approve')
  approve(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: DecisionDto,
  ) {
    return this.refunds.approve(req.user.id, orgId, requestId, body.reason);
  }

  @Post(':requestId/reject')
  reject(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: RejectDto,
  ) {
    return this.refunds.reject(req.user.id, orgId, requestId, body.reason);
  }

  @Post('portions/:portionId/manual-payout')
  manualPayout(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('portionId', ParseUUIDPipe) portionId: string,
    @Body() body: ManualPayoutDto,
  ) {
    return this.refunds.recordManualPayout(req.user.id, orgId, portionId, body.reference);
  }
}
