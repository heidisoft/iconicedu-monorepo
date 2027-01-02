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
import { IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import {
  TUTORING_PAYMENT_OPTIONS,
  type SwitchPaymentOptionPayload,
  type TutoringPaymentOption,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { PaymentOptionSwitchService } from './payment-option-switch.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

class PreviewQuery {
  @IsIn(TUTORING_PAYMENT_OPTIONS) toOption!: TutoringPaymentOption;
  @IsOptional() @Matches(DATE) effectiveFrom?: string;
}

class SwitchDto implements SwitchPaymentOptionPayload {
  @IsIn(TUTORING_PAYMENT_OPTIONS) toOption!: TutoringPaymentOption;
  @Matches(DATE) effectiveFrom!: string;
  @IsString() @Length(3, 1000) reason!: string;
  @IsString() @Length(8, 200) @Matches(/^[\w:.-]+$/) operationKey!: string;
  @IsOptional() @IsUUID() payingGuardianAccountId?: string;
  @IsOptional() @IsString() @Length(1, 100) acceptedTermsVersion?: string;
}

/** TASK-010: staff switch a classroom between lesson credit and pay-after. */
@Controller('billing/:orgId/enrollments/:enrollmentId/payment-option')
@UseGuards(AuthGuard)
export class PaymentOptionSwitchController {
  constructor(private readonly switches: PaymentOptionSwitchService) {}

  @Get('preview')
  @Header('Cache-Control', 'no-store')
  preview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Query() query: PreviewQuery,
  ) {
    return this.switches.preview(req.user.id, orgId, enrollmentId, query);
  }

  @Post()
  switchOption(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: SwitchDto,
  ) {
    return this.switches.switchOption(req.user.id, orgId, enrollmentId, body);
  }
}
