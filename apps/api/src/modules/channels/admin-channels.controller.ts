import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { parseAdminChannelListQuery } from './admin-channels.dto';
import { AdminChannelsService } from './admin-channels.service';

@Controller('admin/channels/:orgId')
@UseGuards(AuthGuard)
export class AdminChannelsController {
  constructor(private readonly adminChannels: AdminChannelsService) {}

  /** One page of the org's channels for the admin Channels list. */
  @Get()
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.adminChannels.list(req.user.id, orgId, parseAdminChannelListQuery(query));
  }
}
