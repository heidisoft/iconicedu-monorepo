import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { ConversationAuditRequest } from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { ConversationAuditService } from './conversation-audit.service';

/** Reading direct and group messages for safeguarding; needs `messages.audit`. */
@Controller('conversation-audit/:orgId')
@UseGuards(AuthGuard)
export class ConversationAuditController {
  constructor(private readonly audit: ConversationAuditService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  find(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query('search') search?: string,
  ) {
    return this.audit.find(req.user.id, orgId, search);
  }

  /** A POST, because it writes to the audit log and the reason must not be in a URL. */
  @Post(':channelId/messages')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  read(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Body() body: ConversationAuditRequest,
  ) {
    return this.audit.read(req.user.id, orgId, channelId, body);
  }
}
