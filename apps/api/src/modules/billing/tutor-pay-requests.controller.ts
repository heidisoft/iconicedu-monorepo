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
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { GradeLevel } from '@iconicedu/shared-types';
import type {
  ApproveTutorPayRequestPayload,
  DeclineTutorPayRequestPayload,
  SubmitTutorPayRequestPayload,
  TutorPayLinePayload,
} from '@iconicedu/shared-types';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { TutorPayRequestsService } from './tutor-pay-requests.service';

const MAX_HOURLY = 2_000_000_000;
const given = (_: unknown, value: unknown) => value !== undefined;

class PayLineDto implements TutorPayLinePayload {
  @ValidateIf((line: PayLineDto) => line.subject === undefined)
  @IsUUID()
  subjectId?: string;

  @ValidateIf((line: PayLineDto) => line.subjectId === undefined)
  @IsString()
  @Length(1, 200)
  subject?: string;

  @ValidateIf((_, value) => value !== null)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsEnum(GradeLevel, { each: true })
  gradeIds!: GradeLevel[] | null;

  @IsInt() @Min(1) @Max(MAX_HOURLY) hourlyRateMinor!: number;
}

class PayRatesDto {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;

  @ValidateIf(given)
  @IsInt()
  @Min(1)
  @Max(MAX_HOURLY)
  hourlyRateMinor?: number;

  @ValidateIf(given)
  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => PayLineDto)
  lines?: PayLineDto[];
}

class SubmitTutorPayRequestDto
  extends PayRatesDto
  implements SubmitTutorPayRequestPayload
{
  @IsOptional() @IsString() @Length(0, 1000) note?: string;
}

class ApproveTutorPayRequestDto
  extends PayRatesDto
  implements ApproveTutorPayRequestPayload
{
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) effectiveMonth!: string;
  @IsString() @Length(1, 500) @Matches(/\S/) reason!: string;
}

class DeclineTutorPayRequestDto implements DeclineTutorPayRequestPayload {
  @IsString() @Length(1, 500) @Matches(/\S/) reason!: string;
}

/** The pay a tutor asks for (ADR-026 step 2c, ADR-043 §2), and staff decisions on it. */
@Controller('billing/:orgId/tutor-pay-requests')
@UseGuards(AuthGuard)
export class TutorPayRequestsController {
  constructor(private readonly requests: TutorPayRequestsService) {}

  @Get('self')
  @Header('Cache-Control', 'no-store')
  own(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.requests.own(req.user.id, orgId);
  }

  @Get('self/options')
  @Header('Cache-Control', 'no-store')
  options(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.requests.options(req.user.id, orgId);
  }

  @Post('self')
  @Header('Cache-Control', 'no-store')
  submit(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: SubmitTutorPayRequestDto,
  ) {
    return this.requests.submit(
      req.user.id,
      orgId,
      body,
      extractBearerToken(req.headers.authorization),
    );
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
