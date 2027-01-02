import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { SetTutorOptionRulePayload } from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { TutorOptionsService } from './tutor-options.service';

/** What tutors may do themselves (ADR-032). */
@Controller('tutor-options')
@UseGuards(AuthGuard)
export class TutorOptionsController {
  constructor(private readonly options: TutorOptionsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  org(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.options.getOrg(req.user.id, orgId);
  }

  @Get('tutors/:tutorProfileId')
  @Header('Cache-Control', 'no-store')
  tutor(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Param('tutorProfileId') tutorProfileId: string,
  ) {
    return this.options.getTutor(req.user.id, orgId, tutorProfileId);
  }

  @Post('rules')
  setRule(@Req() req: AuthenticatedRequest, @Body() body: SetTutorOptionRulePayload) {
    return this.options.setRule(req.user.id, body);
  }
}
