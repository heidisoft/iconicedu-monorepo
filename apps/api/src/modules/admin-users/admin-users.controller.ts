import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';
import {
  parseAdminAccountUpdate,
  parseAdminProfileDetails,
  parseAdminUserSettings,
} from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';
import { AdminUserDirectoryService } from './admin-user-directory.service';
import { AdminFamiliesService } from './admin-families.service';
import { AdminFamilyPeopleService } from './admin-family-people.service';
import { AdminParticipantsService } from './admin-participants.service';
import {
  AdminUserLifecycleService,
  type AdminAccountInviteInput,
  type AdminInviteInput,
} from './admin-user-lifecycle.service';

@Controller('admin/users/:orgId')
@UseGuards(AuthGuard)
export class AdminUsersController {
  constructor(
    private readonly adminUsers: AdminUsersService,
    private readonly directory: AdminUserDirectoryService,
    private readonly lifecycle: AdminUserLifecycleService,
    private readonly families: AdminFamiliesService,
    private readonly participants: AdminParticipantsService,
    private readonly familyPeople: AdminFamilyPeopleService,
  ) {}

  /** The people an admin may add to a classroom or a channel (ADR-038 phase 4f). */
  @Get('participants')
  @Header('Cache-Control', 'no-store')
  listParticipants(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.participants.list(req.user.id, orgId);
  }

  /**
   * The admin Families list: the families the reader may view (ADR-038 phase 4f),
   * active ones unless `status=archived` (ADR-040 §1).
   */
  @Get('families')
  @Header('Cache-Control', 'no-store')
  listFamilies(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query('status') status?: string,
  ) {
    return this.families.list(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      orgId,
      status === 'archived' ? 'archived' : 'active',
    );
  }

  /** The family page: its people, invites, actions and billing summary (ADR-040 §1). */
  @Get('families/:familyId')
  @Header('Cache-Control', 'no-store')
  familyPage(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.families.detail(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      orgId,
      familyId,
    );
  }

  /** Renames a family (ADR-040 §1). */
  @Patch('families/:familyId')
  renameFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: unknown,
  ) {
    return this.families.rename(req.user.id, orgId, familyId, body);
  }

  /** Adds people who are already in the academy to a family (ADR-042 §8). */
  @Post('families/:familyId/people')
  @HttpCode(200)
  addFamilyPeople(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: unknown,
  ) {
    return this.familyPeople.addPeople(req.user.id, orgId, familyId, body);
  }

  /** Edits a family member's details (ADR-042 §8). */
  @Patch('families/:familyId/people/:accountId')
  updateFamilyPerson(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: unknown,
  ) {
    return this.familyPeople.updatePerson(req.user.id, orgId, familyId, accountId, body);
  }

  /** Takes a person out of a family and keeps their account (ADR-042 §8). */
  @Delete('families/:familyId/people/:accountId')
  removeFamilyPerson(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.familyPeople.removePerson(req.user.id, orgId, familyId, accountId);
  }

  /** Sets how a guardian and a child of a family are related (ADR-042 §8). */
  @Put('families/:familyId/links')
  setFamilyRelation(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: unknown,
  ) {
    return this.familyPeople.setRelation(req.user.id, orgId, familyId, body);
  }

  /** Archives a family, unless it has classes booked or a bill unpaid (ADR-040 §1). */
  @Post('families/:familyId/archive')
  @HttpCode(200)
  archiveFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.families.archive(req.user.id, orgId, familyId);
  }

  /** Brings an archived family back (ADR-040 §1). */
  @Post('families/:familyId/restore')
  @HttpCode(200)
  restoreFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.families.restore(req.user.id, orgId, familyId);
  }

  /** Invites someone by email, or sends them a login link. */
  @Post('invites')
  invite(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: AdminInviteInput,
  ) {
    return this.lifecycle.invite(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      orgId,
      body,
    );
  }

  /** Invites, or sends a login link to, someone already in the directory. */
  @Post('accounts/:accountId/invite')
  inviteAccount(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: AdminAccountInviteInput,
  ) {
    return this.lifecycle.inviteAccount(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      orgId,
      accountId,
      body,
    );
  }

  /** Removes someone from this workspace. */
  @Delete('accounts/:accountId')
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.lifecycle.remove(req.user.id, orgId, accountId);
  }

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
