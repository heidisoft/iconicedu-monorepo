import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { SpacesService } from '@iconicedu/api/modules/spaces/spaces.service';
import { LearningSpaceRelationsService } from '@iconicedu/api/modules/spaces/learning-space-relations.service';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';

function requireOrgId(orgId: string | undefined): asserts orgId is string {
  if (!orgId || typeof orgId !== 'string') {
    throw new BadRequestException('orgId is required');
  }
}

@Controller('spaces')
export class SpacesController {
  constructor(
    private readonly spacesService: SpacesService,
    private readonly relations: LearningSpaceRelationsService,
  ) {}

  /** The classrooms the person can see, with their links and people (web's sidebar). */
  @Get('relations')
  @UseGuards(AuthGuard)
  relationsList(
    @Req() req: AuthenticatedRequest,
    @Query('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.relations.list(extractBearerToken(req.headers.authorization), orgId);
  }

  /** The classroom a channel belongs to, or null (web's classroom page). */
  @Get('by-channel/:channelId')
  @UseGuards(AuthGuard)
  byChannel(
    @Req() req: AuthenticatedRequest,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Query('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.relations.byChannel(
      extractBearerToken(req.headers.authorization),
      orgId,
      channelId,
    );
  }

  @Get()
  @UseGuards(AuthGuard)
  list(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    requireOrgId(orgId);
    return this.spacesService.list(extractBearerToken(req.headers.authorization), orgId);
  }

  @Get('support-channel')
  @UseGuards(AuthGuard)
  supportChannel(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    requireOrgId(orgId);
    return this.spacesService.supportChannel(
      extractBearerToken(req.headers.authorization),
      orgId,
    );
  }

  @Get('channel-meta')
  @UseGuards(AuthGuard)
  channelMeta(@Req() req: AuthenticatedRequest, @Query('channelId') channelId: string) {
    if (!channelId || typeof channelId !== 'string') {
      throw new BadRequestException('channelId is required');
    }
    return this.spacesService.channelMeta(
      extractBearerToken(req.headers.authorization),
      channelId,
    );
  }

  @Get('channels')
  @UseGuards(AuthGuard)
  channelsForProfile(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
    @Query('accountId') accountId: string,
  ) {
    requireOrgId(orgId);
    return this.spacesService.channels(
      extractBearerToken(req.headers.authorization),
      orgId,
      profileId,
      accountId,
    );
  }

  @Get(':spaceId/channels')
  @UseGuards(AuthGuard)
  channels(
    @Req() req: AuthenticatedRequest,
    @Param('spaceId') _spaceId: string,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
    @Query('accountId') accountId: string,
  ) {
    requireOrgId(orgId);
    return this.spacesService.channels(
      extractBearerToken(req.headers.authorization),
      orgId,
      profileId,
      accountId,
    );
  }

  @Get(':spaceId/participants')
  @UseGuards(AuthGuard)
  participants(
    @Req() req: AuthenticatedRequest,
    @Param('spaceId') spaceId: string,
    @Query('orgId') orgId: string,
  ) {
    requireOrgId(orgId);
    return this.spacesService.participants(
      extractBearerToken(req.headers.authorization),
      orgId,
      spaceId,
    );
  }
}
