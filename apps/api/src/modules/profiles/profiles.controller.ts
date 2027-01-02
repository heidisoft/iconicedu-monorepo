import type {
  ChildProfileSaveInput,
  EducatorProfileSaveInput,
  ProfileSettingsInput,
  ProfileSettingsSectionInput,
  StaffProfileSaveInput,
} from '@iconicedu/shared-types';
import {
  ProfileSelfServiceService,
  type ProfileAvatarInput,
  type ProfileBasicsInput,
  type ProfilePreferencesInput,
  type EducatorAvailabilityInput,
  type OnboardingStudentInput,
  type OnboardingTeachingInput,
} from './profile-self-service.service';
import { ProfileSettingsService } from './profile-settings.service';
import { ProfileViewsService } from './profile-views.service';
import { TimezoneLocationService } from './timezone-location.service';
import { UpdateProfileLocationDto } from './dto/update-profile-location.dto';
import {
  Body,
  Delete,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { FamilyCurrencyRequestsService } from '@iconicedu/api/modules/billing/family-currency-requests.service';
import { ProfilesService } from '@iconicedu/api/modules/profiles/profiles.service';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';

@Controller('profiles')
export class ProfilesController {
  constructor(
    private readonly profileSettingsService: ProfileSettingsService,
    private readonly profilesService: ProfilesService,
    private readonly timezoneLocationService: TimezoneLocationService,
    private readonly selfService: ProfileSelfServiceService,
    private readonly profileViews: ProfileViewsService,
    private readonly currencyRequests: FamilyCurrencyRequestsService,
  ) {}

  /**
   * People's profiles as the apps show them, each with its kind's details, in place
   * of the web's profile builders (ADR-038 phase 4c). Row-level security decides.
   */
  @Post('views')
  @UseGuards(AuthGuard)
  views(
    @Req() req: AuthenticatedRequest,
    @Body() body: { profileIds?: unknown; orgId?: unknown },
  ) {
    return this.profileViews.byIds(
      extractBearerToken(req.headers.authorization),
      body ?? {},
    );
  }

  // The web sidebar's profile editors (ADR-038 phase 3b). Row-level security decides.
  @Put(':id/basics')
  @UseGuards(AuthGuard)
  saveBasics(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProfileBasicsInput,
  ) {
    return this.selfService.saveBasics(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  @Put(':id/preferences')
  @UseGuards(AuthGuard)
  savePreferences(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProfilePreferencesInput,
  ) {
    return this.selfService.savePreferences(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  @Put(':id/avatar')
  @UseGuards(AuthGuard)
  setAvatar(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProfileAvatarInput,
  ) {
    return this.selfService.setAvatar(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  @Put(':id/staff-details')
  @UseGuards(AuthGuard)
  saveStaffDetails(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StaffProfileSaveInput,
  ) {
    return this.selfService.saveStaffDetails(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  @Put(':id/child-details')
  @UseGuards(AuthGuard)
  saveChildDetails(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ChildProfileSaveInput,
  ) {
    return this.selfService.saveChildDetails(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  @Put(':id/educator-details')
  @UseGuards(AuthGuard)
  saveEducatorDetails(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: EducatorProfileSaveInput,
  ) {
    return this.selfService.saveEducatorDetails(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  /** Mobile onboarding's student step (ADR-038 phase 3c). */
  @Put(':id/onboarding/student')
  @UseGuards(AuthGuard)
  saveOnboardingStudent(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: OnboardingStudentInput,
  ) {
    return this.selfService.saveOnboardingStudent(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  /** Mobile onboarding's subjects-and-grades step (ADR-038 phase 3c). */
  @Put(':id/onboarding/teaching')
  @UseGuards(AuthGuard)
  saveOnboardingTeaching(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: OnboardingTeachingInput,
  ) {
    return this.selfService.saveOnboardingTeaching(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  @Put(':id/educator-availability')
  @UseGuards(AuthGuard)
  saveEducatorAvailability(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: EducatorAvailabilityInput,
  ) {
    return this.selfService.saveEducatorAvailability(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  @Get('location-hint')
  @UseGuards(AuthGuard)
  locationHint(@Query('timezone') timezone: string | undefined) {
    return this.timezoneLocationService.lookup(
      typeof timezone === 'string' ? timezone : '',
    );
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() req: AuthenticatedRequest) {
    return this.profilesService.me(extractBearerToken(req.headers.authorization));
  }

  @Get('by-account')
  @UseGuards(AuthGuard)
  byAccount(@Req() req: AuthenticatedRequest, @Query('accountId') accountId: string) {
    return this.profilesService.byAccount(
      extractBearerToken(req.headers.authorization),
      accountId,
    );
  }

  @Get('active-for-account')
  @UseGuards(AuthGuard)
  activeForAccount(
    @Req() req: AuthenticatedRequest,
    @Query('accountId') accountId: string,
  ) {
    return this.profilesService.activeForAccount(
      extractBearerToken(req.headers.authorization),
      accountId,
    );
  }

  @Post('children')
  @UseGuards(AuthGuard)
  createChildProfile(
    @Req() req: AuthenticatedRequest,
    @Body()
    body: {
      orgId: string;
      displayName: string;
      firstName: string;
      lastName: string;
      gradeLevel: string;
      birthYear: number;
      email?: string | null;
      timezone?: string | null;
      city?: string | null;
      region?: string | null;
      countryCode?: string | null;
      countryName?: string | null;
      postalCode?: string | null;
      themeKey?: string | null;
      locale?: string | null;
    },
  ) {
    return this.profilesService.createChildProfile(
      extractBearerToken(req.headers.authorization),
      body,
    );
  }

  @Get('by-account-ids')
  @UseGuards(AuthGuard)
  byAccountIds(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('accountIds') accountIds: string,
  ) {
    const idList = (accountIds ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    return this.profilesService.byAccountIds(
      extractBearerToken(req.headers.authorization),
      orgId,
      idList,
    );
  }

  @Get()
  @UseGuards(AuthGuard)
  list(@Req() req: AuthenticatedRequest, @Query('ids') ids: string) {
    return this.profilesService.list(
      extractBearerToken(req.headers.authorization),
      ids
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );
  }

  @Get(':id')
  @UseGuards(AuthGuard)
  get(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.profilesService.get(extractBearerToken(req.headers.authorization), id);
  }

  @Get(':id/settings')
  @UseGuards(AuthGuard)
  settings(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.profileSettingsService.get(
      extractBearerToken(req.headers.authorization),
      id,
    );
  }

  @Put(':id/settings')
  @UseGuards(AuthGuard)
  saveSettings(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProfileSettingsInput | ProfileSettingsSectionInput,
  ) {
    return this.profileSettingsService.save(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  @Delete(':id/family-child')
  @UseGuards(AuthGuard)
  removeChild(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.profileSettingsService.remove(
      extractBearerToken(req.headers.authorization),
      id,
    );
  }

  @Put(':id/preferred-currency')
  @UseGuards(AuthGuard)
  async updatePreferredCurrency(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { currency?: string | null },
  ) {
    const accessToken = extractBearerToken(req.headers.authorization);
    const saved = await this.profilesService.updatePreferredCurrency(
      accessToken,
      id,
      body?.currency ?? null,
    );
    return {
      ...saved,
      // ADR-043 §3: set when the family can't be booked in it yet. Staff are told.
      unavailable: await this.currencyRequests.chosen({
        authUserId: req.user.id,
        accessToken,
        profileId: id,
        currency: saved.preferredCurrency,
      }),
    };
  }

  @Put(':id/location')
  @UseGuards(AuthGuard)
  updateLocation(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: UpdateProfileLocationDto,
  ) {
    return this.profilesService.updateLocation(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }

  @Put(':id')
  @UseGuards(AuthGuard)
  update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body()
    body: {
      displayName?: string;
      firstName?: string;
      lastName?: string;
      timezone?: string;
      location?: string;
      avatarUrl?: string;
    },
  ) {
    return this.profilesService.update(
      extractBearerToken(req.headers.authorization),
      id,
      body,
    );
  }
}
