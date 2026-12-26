import {
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { TutorInvitesService } from './tutor-invites.service';

/** ADR-032: the signed-in tutor's own invitation link. */
@Controller('booking/:orgId/tutor/invite')
@UseGuards(AuthGuard)
export class TutorInviteController {
  constructor(private readonly invites: TutorInvitesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  mine(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.invites.mine(req.user.id, orgId);
  }

  @Post()
  issue(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.invites.issue(req.user.id, orgId);
  }

  @Delete()
  revoke(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.invites.revokeMine(req.user.id, orgId);
  }
}

/** A tutor's link on their admin page. */
@Controller('booking/:orgId/admin/tutors/:tutorProfileId/invite')
@UseGuards(AuthGuard)
export class StaffTutorInviteController {
  constructor(private readonly invites: TutorInvitesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
  ) {
    return this.invites.forStaff(req.user.id, orgId, tutorProfileId);
  }

  @Delete()
  revoke(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
  ) {
    return this.invites.revokeForStaff(req.user.id, orgId, tutorProfileId);
  }
}

/**
 * What `/t/<code>` shows before sign-in. Public: tutor-issued codes are 12
 * characters from a 32-letter alphabet, so they can't practically be guessed.
 */
@Controller('booking/public/tutor-links')
export class TutorLinksPublicController {
  constructor(private readonly invites: TutorInvitesService) {}

  @Get(':code')
  @Header('Cache-Control', 'no-store')
  landing(@Param('code') code: string) {
    return this.invites.landing(code);
  }
}
