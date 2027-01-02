import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { AccountsService } from '@iconicedu/api/modules/accounts/accounts.service';
import {
  ProfileSelfServiceService,
  type AccountContactsInput,
} from '@iconicedu/api/modules/profiles/profile-self-service.service';
import { WorkspaceEntryService } from '@iconicedu/api/modules/accounts/workspace-entry.service';
import { SidebarUserService } from '@iconicedu/api/modules/accounts/sidebar-user.service';
import { MyAccountsService } from '@iconicedu/api/modules/accounts/my-accounts.service';
import { PersonasService } from '@iconicedu/api/modules/accounts/personas.service';
import { SignInService } from '@iconicedu/api/modules/accounts/sign-in.service';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';

@Controller('accounts')
export class AccountsController {
  constructor(
    private readonly accountsService: AccountsService,
    private readonly selfService: ProfileSelfServiceService,
    private readonly workspaceEntry: WorkspaceEntryService,
    private readonly sidebarUsers: SidebarUserService,
    private readonly myAccounts: MyAccountsService,
    private readonly personas: PersonasService,
    private readonly signIns: SignInService,
  ) {}

  /**
   * Opening a workspace: the person's account there, found, linked or made, and
   * their family invite (ADR-038 phase 4a). Safe to call on every request.
   */
  @Post('enter')
  @UseGuards(AuthGuard)
  enter(@Req() req: AuthenticatedRequest, @Body() body: { orgId?: string }) {
    return this.workspaceEntry.enter(
      extractBearerToken(req.headers.authorization),
      typeof body?.orgId === 'string' ? body.orgId : '',
    );
  }

  /**
   * Signing in or starting to sign up: the person's account in the workspace,
   * claimed from an invitation or made when they sign up (ADR-038 phase 4e).
   */
  @Post('sign-in')
  @UseGuards(AuthGuard)
  @Header('Cache-Control', 'no-store')
  signIn(
    @Req() req: AuthenticatedRequest,
    @Body() body: { orgSlug?: unknown; intent?: unknown; preferSlug?: unknown },
  ) {
    return this.signIns.signIn(req.user, body ?? {});
  }

  /** Public: whether an email may sign in to a workspace (ADR-038 phase 4e). */
  @Post('login-eligibility')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  loginEligibility(@Body() body: { orgSlug?: unknown; email?: unknown }) {
    return this.signIns.loginEligibility(body ?? {});
  }

  /** Adds a profile of another kind the person's roles allow (ADR-038 phase 4e). */
  @Post(':id/personas')
  @UseGuards(AuthGuard)
  addPersona(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { kind?: unknown },
  ) {
    return this.personas.add(
      req.user,
      extractBearerToken(req.headers.authorization),
      id,
      body ?? {},
    );
  }

  /** Chooses which of the account's profiles to use (ADR-038 phase 4e). */
  @Put(':id/active-profile')
  @UseGuards(AuthGuard)
  switchActiveProfile(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { profileId?: unknown; kind?: unknown },
  ) {
    return this.personas.switchActive(
      req.user,
      extractBearerToken(req.headers.authorization),
      id,
      body ?? {},
    );
  }

  /** The signed-in person's accounts, each with its workspace and roles (ADR-038 phase 4d). */
  @Get('mine')
  @UseGuards(AuthGuard)
  @Header('Cache-Control', 'no-store')
  mine(@Req() req: AuthenticatedRequest) {
    return this.myAccounts.mine(req.user, extractBearerToken(req.headers.authorization));
  }

  /**
   * Who the person can be in this workspace: the active profile (repaired when the
   * stored one is gone), their guardian profile and linked children (ADR-038 phase 4d).
   */
  /** The children linked to the person's own account (ADR-038 phase 5a). */
  @Get(':id/family-links')
  @UseGuards(AuthGuard)
  @Header('Cache-Control', 'no-store')
  familyLinks(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.myAccounts.familyLinks(
      req.user,
      extractBearerToken(req.headers.authorization),
      id,
    );
  }

  @Post(':id/family-view')
  @UseGuards(AuthGuard)
  @Header('Cache-Control', 'no-store')
  familyView(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.myAccounts.familyView(
      req.user,
      extractBearerToken(req.headers.authorization),
      id,
    );
  }

  /**
   * The signed-in person's own account and the profile they are using or viewing
   * as (one of theirs, or a linked child), for the web sidebar (ADR-038 phase 4b).
   */
  @Get(':id/sidebar-user')
  @UseGuards(AuthGuard)
  sidebarUser(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('profileId', ParseUUIDPipe) profileId: string,
  ) {
    return this.sidebarUsers.sidebarUser(
      req.user,
      extractBearerToken(req.headers.authorization),
      { accountId: id, profileId },
    );
  }

  /** The web sidebar's contact numbers and channels (ADR-038 phase 3b). */
  @Put(':id/contacts')
  @UseGuards(AuthGuard)
  saveContacts(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AccountContactsInput,
  ) {
    return this.selfService.saveContacts(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  /** Mobile onboarding's last step (ADR-038 phase 3c). */
  @Post(':id/onboarding-complete')
  @UseGuards(AuthGuard)
  completeOnboarding(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.selfService.completeOnboarding(
      extractBearerToken(req.headers.authorization),
      id,
    );
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() req: AuthenticatedRequest) {
    return this.accountsService.me(extractBearerToken(req.headers.authorization));
  }

  @Post('link-auth')
  @UseGuards(AuthGuard)
  linkAuth(@Req() req: AuthenticatedRequest, @Body() body: { email: string }) {
    return this.accountsService.linkAuth(
      extractBearerToken(req.headers.authorization),
      body,
    );
  }

  @Put('me')
  @UseGuards(AuthGuard)
  updateMe(
    @Req() req: AuthenticatedRequest,
    @Body() body: { phone?: string; onboardingCompletedAt?: string | null },
  ) {
    return this.accountsService.updateMe(
      extractBearerToken(req.headers.authorization),
      body,
    );
  }

  @Delete('me')
  @UseGuards(AuthGuard)
  deleteMe(@Req() req: AuthenticatedRequest) {
    return this.accountsService.deleteMe(extractBearerToken(req.headers.authorization));
  }

  @Post('activate')
  @UseGuards(AuthGuard)
  activate(@Req() req: AuthenticatedRequest) {
    return this.accountsService.activate(extractBearerToken(req.headers.authorization));
  }

  @Get('by-ids')
  @UseGuards(AuthGuard)
  byIds(@Req() req: AuthenticatedRequest, @Query('ids') ids: string) {
    const idList = (ids ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    return this.accountsService.byIds(
      extractBearerToken(req.headers.authorization),
      idList,
    );
  }
}
