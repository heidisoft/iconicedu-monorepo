import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ChannelsService } from '@iconicedu/api/modules/channels/channels.service';
import { ChannelFilesService } from '@iconicedu/api/modules/channels/channel-files.service';
import { ChannelRowsService } from '@iconicedu/api/modules/channels/channel-rows.service';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUuid(value: string | undefined, name: string): string {
  if (!value || !UUID_PATTERN.test(value)) {
    throw new BadRequestException(`${name} must be a UUID`);
  }
  return value;
}

@Controller('channels')
export class ChannelsController {
  constructor(
    private readonly channelsService: ChannelsService,
    private readonly channelFiles: ChannelFilesService,
    private readonly channelRows: ChannelRowsService,
  ) {}

  /**
   * The org's channels the person can see (or the one with `channelId` or `dmKey`), with
   * members, capabilities and `accountId`'s read states, for web's channel builders.
   */
  @Get('rows')
  @UseGuards(AuthGuard)
  rows(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string | undefined,
    @Query('channelId') channelId: string | undefined,
    @Query('dmKey') dmKey: string | undefined,
    @Query('accountId') accountId: string | undefined,
  ) {
    return this.channelRows.list(extractBearerToken(req.headers.authorization), {
      orgId: requireUuid(orgId, 'orgId'),
      channelId: channelId ? requireUuid(channelId, 'channelId') : undefined,
      dmKey: dmKey || undefined,
      accountId: accountId ? requireUuid(accountId, 'accountId') : undefined,
    });
  }

  /** Some accounts' channel and thread read states, as far as the person may read them. */
  @Get('read-states')
  @UseGuards(AuthGuard)
  readStates(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string | undefined,
    @Query('accountIds') accountIds: string | undefined,
  ) {
    const ids = (accountIds ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .map((id) => requireUuid(id, 'accountIds'));
    return this.channelRows.readStates(
      extractBearerToken(req.headers.authorization),
      requireUuid(orgId, 'orgId'),
      ids,
    );
  }

  @Get('dm-contacts')
  @UseGuards(AuthGuard)
  listDmContacts(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
    @Query('includeAll') includeAll?: string,
  ) {
    return this.channelsService.getDirectMessageContacts(
      extractBearerToken(req.headers.authorization),
      { orgId, profileId, includeAll: includeAll === 'true' },
    );
  }

  @Get('dms')
  @UseGuards(AuthGuard)
  listDms(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
    @Query('accountId') accountId: string,
  ) {
    return this.channelsService.getDirectMessages(
      extractBearerToken(req.headers.authorization),
      { orgId, profileId, accountId },
    );
  }

  @Get('supervised-dms')
  @UseGuards(AuthGuard)
  listSupervisedDms(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('guardianAccountId') guardianAccountId: string,
    @Query('guardianProfileId') guardianProfileId: string,
  ) {
    return this.channelsService.getSupervisedDirectMessages(
      extractBearerToken(req.headers.authorization),
      { orgId, guardianAccountId, guardianProfileId },
    );
  }

  @Get('find-dm')
  @UseGuards(AuthGuard)
  findDm(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
    @Query('otherProfileId') otherProfileId: string,
  ) {
    return this.channelsService.findDirectMessageChannel(
      extractBearerToken(req.headers.authorization),
      { orgId, profileId, otherProfileId },
    );
  }

  @Post('ensure-dm')
  @UseGuards(AuthGuard)
  ensureDm(
    @Req() req: AuthenticatedRequest,
    @Body()
    body: {
      orgId?: string;
      profileId?: string;
      otherProfileId?: string;
    },
  ) {
    return this.channelsService.ensureDirectMessageChannel(
      extractBearerToken(req.headers.authorization),
      {
        orgId: body.orgId ?? '',
        profileId: body.profileId ?? '',
        otherProfileId: body.otherProfileId ?? '',
      },
    );
  }

  @Get('list')
  @UseGuards(AuthGuard)
  list(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('accountId') accountId: string,
  ) {
    return this.channelsService.getChannels(
      extractBearerToken(req.headers.authorization),
      { orgId, accountId },
    );
  }

  /** Browse channels: open channels the person may find and join. */
  @Get('directory')
  @UseGuards(AuthGuard)
  directory(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
  ) {
    return this.channelsService.directory(req.user.id, { orgId, profileId });
  }

  /** What the caller may do here. Web and mobile show or hide controls from it. */
  @Get(':channelId/access')
  @UseGuards(AuthGuard)
  access(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
  ) {
    return this.channelsService.getAccess(req.user.id, { orgId, profileId, channelId });
  }

  @Post(':channelId/join')
  @UseGuards(AuthGuard)
  join(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Body() body: { orgId?: string; profileId?: string; agreedToRules?: boolean },
  ) {
    return this.channelsService.join(req.user.id, {
      agreedToRules: body?.agreedToRules === true,
      orgId: body?.orgId ?? '',
      profileId: body?.profileId ?? '',
      channelId,
    });
  }

  @Get(':channelId/dm-meta')
  @UseGuards(AuthGuard)
  dmMeta(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
    @Query('accountId') accountId: string,
  ) {
    return this.channelsService.getDirectMessageChannelMeta(
      extractBearerToken(req.headers.authorization),
      { orgId, profileId, accountId, channelId },
    );
  }

  @Get(':channelId/meta')
  @UseGuards(AuthGuard)
  meta(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Query('orgId') orgId: string,
    @Query('accountId') accountId: string,
  ) {
    return this.channelsService.getChannelMeta(
      extractBearerToken(req.headers.authorization),
      { orgId, accountId, channelId },
    );
  }

  @Get(':channelId/membership')
  @UseGuards(AuthGuard)
  membership(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
  ) {
    return this.channelsService.getMembership(
      extractBearerToken(req.headers.authorization),
      { orgId, channelId, profileId },
    );
  }

  /** The channel's files and pictures the person may see (ADR-038 phase 5a). */
  @Get(':channelId/files')
  @UseGuards(AuthGuard)
  files(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
  ) {
    return this.channelFiles.list(extractBearerToken(req.headers.authorization), {
      orgId,
      channelId,
      profileId,
    });
  }

  @Get(':channelId/members')
  @UseGuards(AuthGuard)
  members(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
  ) {
    return this.channelsService.getChannelMembers(
      extractBearerToken(req.headers.authorization),
      { orgId, channelId, profileId },
    );
  }

  @Get(':channelId/read-state')
  @UseGuards(AuthGuard)
  getReadState(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Query('accountId') accountId: string,
    @Query('threadId') threadId?: string,
  ) {
    return this.channelsService.getReadState(
      extractBearerToken(req.headers.authorization),
      { channelId, accountId, threadId },
    );
  }

  @Post(':channelId/read-state')
  @UseGuards(AuthGuard)
  markReadState(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Body()
    body: {
      orgId: string;
      accountId: string;
      profileId: string;
      threadId?: string | null;
      lastReadMessageId?: string | null;
    },
  ) {
    return this.channelsService.markReadState(
      extractBearerToken(req.headers.authorization),
      {
        ...body,
        channelId,
      },
    );
  }

  @Post(':channelId/read')
  @UseGuards(AuthGuard)
  markRead(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Body()
    body: {
      orgId: string;
      accountId: string;
      profileId: string;
      lastReadMessageId?: string;
    },
  ) {
    return this.channelsService.markRead(extractBearerToken(req.headers.authorization), {
      ...body,
      channelId,
    });
  }

  @Post(':channelId/mark-unread')
  @UseGuards(AuthGuard)
  markUnread(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Body()
    body: {
      orgId: string;
      accountId: string;
      profileId: string;
      fromMessageId?: string | null;
    },
  ) {
    return this.channelsService.markUnread(
      extractBearerToken(req.headers.authorization),
      { ...body, channelId },
    );
  }

  @Patch(':channelId/archive')
  @UseGuards(AuthGuard)
  archiveChannel(
    @Req() req: AuthenticatedRequest,
    @Param('channelId') channelId: string,
    @Body() body: { orgId?: string },
  ) {
    return this.channelsService.archiveChannel(req.user.id, {
      orgId: body?.orgId ?? '',
      channelId,
    });
  }
}
