import {
  Body,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { SendFamilyInviteInput } from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';
import { FamilyInvitesService } from './family-invites.service';

/** The web family settings: send and cancel invites, and accept the caller's own. */
@Controller('family-invites')
@UseGuards(AuthGuard)
export class FamilyInvitesController {
  constructor(private readonly invites: FamilyInvitesService) {}

  @Post()
  send(@Req() req: AuthenticatedRequest, @Body() body: SendFamilyInviteInput) {
    return this.invites.send(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      body,
    );
  }

  @Post('auto-accept')
  autoAccept(@Req() req: AuthenticatedRequest, @Body() body: { orgId: string }) {
    return this.invites.autoAccept(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      body?.orgId,
    );
  }

  @Delete(':id')
  revoke(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('orgId') orgId: string,
  ) {
    return this.invites.revoke(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      { orgId, inviteId: id },
    );
  }
}
