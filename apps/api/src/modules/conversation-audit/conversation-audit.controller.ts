import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { ConversationAuditRequest } from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { MessageReportsService } from '@iconicedu/api/modules/message-reports/message-reports.service';
import { ConversationAuditService } from './conversation-audit.service';

/** Reading any conversation for safeguarding; needs `messages.audit`. */
@Controller('conversation-audit/:orgId')
@UseGuards(AuthGuard)
export class ConversationAuditController {
  constructor(
    private readonly audit: ConversationAuditService,
    private readonly reports: MessageReportsService,
  ) {}

  @Get(':channelId')
  @Header('Cache-Control', 'no-store')
  conversation(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
  ) {
    return this.audit.conversation(req.user.id, orgId, channelId);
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

  /** Sends a message to **Reported messages**; the conversation itself is untouched. */
  @Post(':channelId/messages/:messageId/flag')
  @HttpCode(200)
  flag(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.reports.flagAudited(req.user.id, { orgId, channelId, messageId, body });
  }
}
