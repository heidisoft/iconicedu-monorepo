import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type {
  ApproveTutorPayRequestPayload,
  DeclineTutorPayRequestPayload,
  SubmitTutorPayRequestPayload,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { TutorPayRequestsService } from './tutor-pay-requests.service';

class SubmitTutorPayRequestDto implements SubmitTutorPayRequestPayload {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsInt() @Min(1) @Max(2_000_000_000) hourlyRateMinor!: number;
  @IsOptional() @IsString() @Length(0, 1000) note?: string;
}

class SubjectHourlyRateDto {
  @IsUUID() subjectId!: string;
  @IsInt() @Min(1) @Max(2_000_000_000) hourlyRateMinor!: number;
}

class ApproveTutorPayRequestDto implements ApproveTutorPayRequestPayload {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsInt() @Min(1) @Max(2_000_000_000) hourlyRateMinor!: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SubjectHourlyRateDto)
  subjectHourlyRates?: SubjectHourlyRateDto[];
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) effectiveMonth!: string;
  @IsString() @Length(1, 500) @Matches(/\S/) reason!: string;
}

class DeclineTutorPayRequestDto implements DeclineTutorPayRequestPayload {
  @IsString() @Length(1, 500) @Matches(/\S/) reason!: string;
}

/** ADR-026 step 2c: the pay a tutor asks for at sign-up, and staff decisions on it. */
@Controller('billing/:orgId/tutor-pay-requests')
@UseGuards(AuthGuard)
export class TutorPayRequestsController {
  constructor(private readonly requests: TutorPayRequestsService) {}

  @Get('self')
  @Header('Cache-Control', 'no-store')
  own(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.requests.own(req.user.id, orgId);
  }

  @Post('self')
  @Header('Cache-Control', 'no-store')
  submit(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: SubmitTutorPayRequestDto,
  ) {
    return this.requests.submit(req.user.id, orgId, body);
  }

  @Get('pending')
  @Header('Cache-Control', 'no-store')
  pending(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.requests.listPending(req.user.id, orgId);
  }

  @Post(':requestId/approve')
  @Header('Cache-Control', 'no-store')
  approve(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: ApproveTutorPayRequestDto,
  ) {
    return this.requests.approve(req.user.id, orgId, requestId, body);
  }

  @Post(':requestId/decline')
  @Header('Cache-Control', 'no-store')
  decline(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: DeclineTutorPayRequestDto,
  ) {
    return this.requests.decline(req.user.id, orgId, requestId, body);
  }
}
