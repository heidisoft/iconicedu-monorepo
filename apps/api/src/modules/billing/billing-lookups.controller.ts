import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { BillingLookupsService } from './billing-lookups.service';

/** Families, guardians, learners, subjects, tutors and classrooms for staff form selects. */
@Controller('billing/:orgId')
@UseGuards(AuthGuard)
export class BillingLookupsController {
  constructor(private readonly lookupsService: BillingLookupsService) {}

  @Get('lookups')
  @Header('Cache-Control', 'no-store')
  lookups(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.lookupsService.lookups(req.user.id, orgId);
  }
}
