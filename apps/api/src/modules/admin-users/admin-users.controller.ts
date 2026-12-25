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
import {
  parseAdminAccountUpdate,
  parseAdminProfileDetails,
  parseAdminUserSettings,
} from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';

@Controller('admin/users/:orgId')
@UseGuards(AuthGuard)
export class AdminUsersController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  /** Parents/guardians and children linked to an account, for the admin Family tab. */
  @Get('accounts/:accountId/family')
  getFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.adminUsers.getFamily(req.user.id, orgId, accountId);
  }

  /** Admin edit of a user's sign-in email, role, names and contact details. */
  @Put('accounts/:accountId')
  updateAccount(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: unknown,
  ) {
    return this.adminUsers.updateAccount(
      req.user.id,
      orgId,
      accountId,
      parseAdminAccountUpdate(body),
    );
  }

  /** Admin edit of a user's preferred currency and notification contact channels. */
  @Put('accounts/:accountId/settings')
  saveUserSettings(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: unknown,
  ) {
    return this.adminUsers.saveUserSettings(
      req.user.id,
      orgId,
      accountId,
      parseAdminUserSettings(body),
    );
  }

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
