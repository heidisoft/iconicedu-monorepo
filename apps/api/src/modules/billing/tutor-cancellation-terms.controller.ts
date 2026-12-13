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
  IsBoolean,
  IsIn,
  IsInt,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import type { TutorCancellationTermsValues } from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { TutorCancellationTermsService } from './tutor-cancellation-terms.service';

class SubmitCancellationTermsDto implements TutorCancellationTermsValues {
  @IsInt() @Min(0) @Max(10) lateCancelAllowancePerMonth!: number;
  @IsBoolean() lateMovesCount!: boolean;
}

class DecideCancellationTermsDto {
  @IsIn(['approved', 'declined']) decision!: 'approved' | 'declined';
  @IsString() @Length(1, 500) @Matches(/\S/) reason!: string;
}

@Controller('billing/:orgId/tutor-cancellation-terms')
@UseGuards(AuthGuard)
export class TutorCancellationTermsController {
  constructor(private readonly terms: TutorCancellationTermsService) {}

  @Get('self')
  @Header('Cache-Control', 'no-store')
  own(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.terms.own(req.user.id, orgId);
  }

  @Post('self')
  submit(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: SubmitCancellationTermsDto,
  ) {
    return this.terms.submit(req.user.id, orgId, body);
  }

  @Get('pending')
  @Header('Cache-Control', 'no-store')
  pending(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.terms.listPending(req.user.id, orgId);
  }

  @Post(':termsId/decision')
  decide(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('termsId', ParseUUIDPipe) termsId: string,
    @Body() body: DecideCancellationTermsDto,
  ) {
    return this.terms.decide(req.user.id, orgId, termsId, body);
  }
}
