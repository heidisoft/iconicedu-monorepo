import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { parseAdminChannelListQuery, parseChannelPayload } from './admin-channels.dto';
import { AdminChannelWriteService } from './admin-channel-write.service';
import { AdminChannelsService } from './admin-channels.service';

@Controller('admin/channels/:orgId')
@UseGuards(AuthGuard)
export class AdminChannelsController {
  constructor(
    private readonly adminChannels: AdminChannelsService,
    private readonly channelWrites: AdminChannelWriteService,
  ) {}

  /** One page of the org's channels for the admin Channels list. */
  @Get()
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.adminChannels.list(req.user.id, orgId, parseAdminChannelListQuery(query));
  }

  /** One channel with its members, for the editor. */
  @Get(':channelId')
  detail(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
  ) {
    return this.adminChannels.detail(req.user.id, orgId, channelId);
  }

  @Post()
  create(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: unknown,
  ) {
    return this.channelWrites.create(req.user.id, orgId, parseChannelPayload(body));
  }

  @Patch(':channelId')
  update(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Body() body: unknown,
  ) {
    return this.channelWrites.update(
      req.user.id,
      orgId,
      channelId,
      parseChannelPayload(body),
    );
  }

  @Post(':channelId/archive')
  archive(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
  ) {
    return this.channelWrites.setStatus(req.user.id, orgId, channelId, 'archived');
  }

  @Post(':channelId/restore')
  restore(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
  ) {
    return this.channelWrites.setStatus(req.user.id, orgId, channelId, 'active');
  }

  @Delete(':channelId')
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
  ) {
    return this.channelWrites.remove(req.user.id, orgId, channelId);
  }
}
