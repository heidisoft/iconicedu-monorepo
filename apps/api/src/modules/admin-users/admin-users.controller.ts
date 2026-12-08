import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { parseAdminProfileDetails } from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';

@Controller('admin/users/:orgId')
@UseGuards(AuthGuard)
export class AdminUsersController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  /** Admin edit of a user's role-specific profile sections (student, tutor, staff). */
  @Put('profiles/:profileId/details')
  saveProfileDetails(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('profileId', ParseUUIDPipe) profileId: string,
    @Body() body: unknown,
  ) {
    return this.adminUsers.saveProfileDetails(
      req.user.id,
      orgId,
      profileId,
      parseAdminProfileDetails(body),
    );
  }
}
