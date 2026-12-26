import { Body, Controller, Get, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';
import { parseCreateWorkspaceInput } from '@iconicedu/api/modules/onboarding/create-workspace.dto';
import { OnboardingService } from '@iconicedu/api/modules/onboarding/onboarding.service';
import {
  ProfileOnboardingStatusService,
  type SaveProfileOnboardingStatusInput,
} from '@iconicedu/api/modules/onboarding/profile-onboarding-status.service';

@Controller()
export class OnboardingController {
  constructor(
    private readonly onboardingService: OnboardingService,
    private readonly profileOnboardingStatus: ProfileOnboardingStatusService,
  ) {}

  @Get('onboarding/status')
  @UseGuards(AuthGuard)
  status(@Req() req: AuthenticatedRequest) {
    return this.onboardingService.getStatus(
      extractBearerToken(req.headers.authorization),
    );
  }

  @Get('onboarding/profile-status')
  @UseGuards(AuthGuard)
  profileStatus(@Req() req: AuthenticatedRequest, @Query('profileId') profileId: string) {
    return this.profileOnboardingStatus.get(
      extractBearerToken(req.headers.authorization),
      profileId,
    );
  }

  @Put('onboarding/profile-status')
  @UseGuards(AuthGuard)
  saveProfileStatus(
    @Req() req: AuthenticatedRequest,
    @Body() body: SaveProfileOnboardingStatusInput,
  ) {
    return this.profileOnboardingStatus.save(
      extractBearerToken(req.headers.authorization),
      body ?? {},
    );
  }

  @Get('onboarding/signup-options')
  @UseGuards(AuthGuard)
  signupOptions(@Req() req: AuthenticatedRequest, @Query('org') orgSlug?: string) {
    return this.onboardingService.signupOptions(
      extractBearerToken(req.headers.authorization),
      orgSlug,
    );
  }

  @Post('onboarding/role')
  @UseGuards(AuthGuard)
  role(
    @Req() req: AuthenticatedRequest,
    @Query('org') orgSlug: string | undefined,
    @Body()
    body: {
      role?: unknown;
      staffAccessCode?: unknown;
      referralCode?: string;
      referrerName?: string;
    },
  ) {
    return this.onboardingService.completeRole(
      extractBearerToken(req.headers.authorization),
      body,
      orgSlug,
    );
  }

  @Post('onboarding/student')
  @UseGuards(AuthGuard)
  student(
    @Req() req: AuthenticatedRequest,
    @Query('org') orgSlug: string | undefined,
    @Body() body: { inviteCode?: unknown },
  ) {
    return this.onboardingService.completeStudent(
      extractBearerToken(req.headers.authorization),
      body,
      orgSlug,
    );
  }

  @Post('onboarding/class-request')
  @UseGuards(AuthGuard)
  classRequest(
    @Req() req: AuthenticatedRequest,
    @Body()
    body: {
      requestIntent?: unknown;
      studentProfileIds?: unknown;
      subjects?: unknown;
      otherSubject?: unknown;
      learningGoals?: unknown;
      specialRequirements?: unknown;
      preferredTutorName?: unknown;
      tutorReferredBy?: unknown;
    },
  ) {
    return this.onboardingService.submitClassRequest(
      extractBearerToken(req.headers.authorization),
      body,
    );
  }

  @Post('orgs/bootstrap')
  @UseGuards(AuthGuard)
  bootstrapOrg(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.onboardingService.bootstrapOrg(
      extractBearerToken(req.headers.authorization),
      parseCreateWorkspaceInput(body),
    );
  }
}
