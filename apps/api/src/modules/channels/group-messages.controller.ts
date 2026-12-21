import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';
import { GROUP_MESSAGE_MAX_PEOPLE } from '@iconicedu/shared-types';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { GroupMessagesService, type GroupActor } from './group-messages.service';

class GroupActorBody {
  @IsUUID()
  orgId!: string;

  @IsUUID()
  profileId!: string;
}

class ChoosePeopleBody extends GroupActorBody {
  /** The people to add; whoever asks is always in the group. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(GROUP_MESSAGE_MAX_PEOPLE)
  @IsUUID('all', { each: true })
  profileIds!: string[];
}

function actorOf(
  req: AuthenticatedRequest,
  { orgId, profileId }: { orgId: string; profileId: string },
): GroupActor {
  return {
    authUserId: req.user.id,
    accessToken: extractBearerToken(req.headers.authorization),
    orgId,
    profileId,
  };
}

@Controller('channels')
@UseGuards(AuthGuard)
export class GroupMessagesController {
  constructor(private readonly groups: GroupMessagesService) {}

  /** Who can be in a new group, or be added to `channelId`, and why others can't. */
  @Get('group-options')
  options(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
    @Query('channelId') channelId?: string,
  ) {
    return this.groups.options(actorOf(req, { orgId, profileId }), channelId);
  }

  @Post('groups')
  start(@Req() req: AuthenticatedRequest, @Body() body: ChoosePeopleBody) {
    return this.groups.start(actorOf(req, body), body.profileIds);
  }

  /** Starts a new group from this conversation, which stays as it is. */
  @Post(':channelId/add-people')
  addPeople(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Body() body: ChoosePeopleBody,
  ) {
    return this.groups.start(actorOf(req, body), body.profileIds, channelId);
  }

  @Post(':channelId/leave')
  leave(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Body() body: GroupActorBody,
  ) {
    return this.groups.leave(actorOf(req, body), channelId);
  }

  @Get(':channelId/origin')
  origin(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
  ) {
    return this.groups.origin(actorOf(req, { orgId, profileId }), channelId);
  }
}
