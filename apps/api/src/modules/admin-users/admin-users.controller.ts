import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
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
import { AdminUserDirectoryService } from './admin-user-directory.service';

@Controller('admin/users/:orgId')
@UseGuards(AuthGuard)
export class AdminUsersController {
  constructor(
    private readonly adminUsers: AdminUsersService,
    private readonly directory: AdminUserDirectoryService,
  ) {}

  /** The Users directory, scoped to the people the reader may see (ADR-037). */
  @Get('directory')
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: Record<string, string | undefined>,
  ) {
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 25);
    return this.directory.list(req.user.id, orgId, {
      page: Number.isSafeInteger(page) && page > 0 ? page : 1,
      pageSize:
        Number.isSafeInteger(pageSize) && pageSize > 0 && pageSize <= 200 ? pageSize : 25,
      search: (query.search ?? '').slice(0, 200),
      status: query.status ?? 'all',
      role: query.role ?? 'all',
      sortBy: query.sortBy === 'created' ? 'created' : 'recently_active',
    });
  }

  /** What the reader may do to this person: view, edit, change their role (ADR-037). */
  @Get('accounts/:accountId/access')
  @Header('Cache-Control', 'no-store')
  access(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.adminUsers.access(req.user.id, orgId, accountId);
  }

  /** What the admin person page edits, with what the reader may do (ADR-037). */
  @Get('accounts/:accountId/editor')
  @Header('Cache-Control', 'no-store')
  editor(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.adminUsers.editor(req.user.id, orgId, accountId);
  }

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
