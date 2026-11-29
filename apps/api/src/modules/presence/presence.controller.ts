import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  PresenceService,
  type PresenceUpdateInput,
} from '@iconicedu/api/modules/presence/presence.service';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';

@Controller('presence')
export class PresenceController {
  constructor(private readonly presenceService: PresenceService) {}

  @Get()
  @UseGuards(AuthGuard)
  list(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('profileIds') profileIds: string,
  ) {
    return this.presenceService.list(extractBearerToken(req.headers.authorization), {
      orgId,
      profileIds: profileIds
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    });
  }

  @Post()
  @UseGuards(AuthGuard)
  update(@Req() req: AuthenticatedRequest, @Body() body: PresenceUpdateInput) {
    return this.presenceService.update(
      extractBearerToken(req.headers.authorization),
      body,
    );
  }
}
