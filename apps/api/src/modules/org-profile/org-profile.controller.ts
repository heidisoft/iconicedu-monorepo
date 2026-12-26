import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { parseOrgProfileInput } from './org-profile.dto';
import { OrgProfileService } from './org-profile.service';

@Controller('orgs/:orgId/profile')
@UseGuards(AuthGuard)
export class OrgProfileController {
  constructor(private readonly orgProfile: OrgProfileService) {}

  @Get()
  get(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.orgProfile.get(req.user.id, orgId);
  }

  @Put()
  update(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: unknown,
  ) {
    return this.orgProfile.update(req.user.id, orgId, parseOrgProfileInput(body));
  }
}
