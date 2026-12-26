import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Query,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type {
  MessageEditTextInput,
  MessageSendFileInput,
  MessageSendFilesInput,
  MessageSendTextInput,
} from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { MessageRowsService } from '@iconicedu/api/modules/messages/message-rows.service';
import {
  listAcknowledgements,
  setAcknowledgement,
} from '@iconicedu/api/modules/messages/message-acknowledgements';
import {
  setMessageSaved,
  type MessageSavedInput,
} from '@iconicedu/api/modules/messages/message-saves';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: string | undefined, name: string): string {
  if (!value || !UUID_PATTERN.test(value)) {
    throw new BadRequestException(`${name} must be a UUID`);
  }
  return value;
}

function optionalUuid(value: string | undefined, name: string): string | undefined {
  return value ? uuid(value, name) : undefined;
}

@Controller('messages')
export class MessagesController {
  constructor(
    private readonly messagesService: MessagesService,
    private readonly messageRows: MessageRowsService,
  ) {}

  /**
   * Messages with their payloads, reactions and the profile's saves, for web's message
   * builders: a channel's (all, or a page), some by id, or a thread's.
   */
  @Get('rows')
  @UseGuards(AuthGuard)
  rows(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string | undefined,
    @Query('channelId') channelId: string | undefined,
    @Query('limit') limit: string | undefined,
    @Query('before') before: string | undefined,
    @Query('messageIds') messageIds: string | undefined,
    @Query('threadId') threadId: string | undefined,
    @Query('parentMessageId') parentMessageId: string | undefined,
    @Query('profileId') profileId: string | undefined,
  ) {
    const pageSize = limit ? Number(limit) : undefined;
    if (
      pageSize !== undefined &&
      (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200)
    ) {
      throw new BadRequestException('limit must be between 1 and 200');
    }
    if (before && Number.isNaN(Date.parse(before))) {
      throw new BadRequestException('before must be a time');
    }
    return this.messageRows.list(extractBearerToken(req.headers.authorization), {
      orgId: uuid(orgId, 'orgId'),
      channelId: optionalUuid(channelId, 'channelId'),
      limit: pageSize,
      before: before || undefined,
      messageIds:
        messageIds === undefined
          ? undefined
          : messageIds
              .split(',')
              .filter(Boolean)
              .map((id) => uuid(id.trim(), 'messageIds')),
      threadId: optionalUuid(threadId, 'threadId'),
      parentMessageId: optionalUuid(parentMessageId, 'parentMessageId'),
      profileId: optionalUuid(profileId, 'profileId'),
    });
  }

  /** Threads with their participants: a channel's, or one by id. */
  @Get('thread-rows')
  @UseGuards(AuthGuard)
  threadRows(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string | undefined,
    @Query('channelId') channelId: string | undefined,
    @Query('threadId') threadId: string | undefined,
  ) {
    if (!channelId && !threadId) {
      throw new BadRequestException('channelId or threadId is required');
    }
    return this.messageRows.threads(extractBearerToken(req.headers.authorization), {
      orgId: uuid(orgId, 'orgId'),
      channelId: optionalUuid(channelId, 'channelId'),
      threadId: optionalUuid(threadId, 'threadId'),
    });
  }

  @Get()
  @UseGuards(AuthGuard)
  list(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('channelId') channelId: string,
    @Query('profileId') profileId: string,
    @Query('accountId') accountId: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
    @Query('threadPreview') threadPreview?: string,
  ) {
    const accessToken = extractBearerToken(req.headers.authorization);
    return this.messagesService.getChannelMessages({
      accessToken,
      orgId,
      channelId,
      profileId,
      accountId,
      limit: limit ? Number(limit) : undefined,
      before,
      threadPreview: threadPreview ? Number(threadPreview) : undefined,
    });
  }

  /**
   * Specific messages of one channel, for refreshing only what a realtime
   * event touched. `ids` is comma-separated (at most 50); messages the caller
   * cannot see, or that were deleted, are simply absent from the result.
   */
  @Get('by-ids')
  @UseGuards(AuthGuard)
  listByIds(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('channelId') channelId: string,
    @Query('ids') ids: string,
    @Query('profileId') profileId: string,
    @Query('accountId') accountId: string,
    @Query('threadPreview') threadPreview?: string,
  ) {
    if (!orgId || !channelId) {
      throw new BadRequestException('orgId and channelId are required');
    }
    const accessToken = extractBearerToken(req.headers.authorization);
    return this.messagesService.getMessagesByIds({
      accessToken,
      orgId,
      channelId,
      messageIds: (ids ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
      profileId,
      accountId,
      threadPreview: threadPreview ? Number(threadPreview) : undefined,
    });
  }

  @Get('thread')
  @UseGuards(AuthGuard)
  listThread(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('channelId') channelId: string,
    @Query('threadId') threadId: string,
    @Query('parentMessageId') parentMessageId: string,
    @Query('profileId') profileId: string,
    @Query('accountId') accountId: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
  ) {
    const accessToken = extractBearerToken(req.headers.authorization);
    return this.messagesService.getThreadMessages({
      accessToken,
      orgId,
      channelId,
      threadId,
      parentMessageId,
      profileId,
      accountId,
      limit: limit ? Number(limit) : undefined,
      before,
    });
  }

  @Post('text')
  @UseGuards(AuthGuard)
  sendText(@Req() req: AuthenticatedRequest, @Body() body: MessageSendTextInput) {
    const accessToken = extractBearerToken(req.headers.authorization);
    return this.messagesService.sendTextMessage(req.user.id, accessToken, body);
  }

  @Post('file')
  @UseGuards(AuthGuard)
  sendFile(@Req() req: AuthenticatedRequest, @Body() body: MessageSendFileInput) {
    const accessToken = extractBearerToken(req.headers.authorization);
    return this.messagesService.sendFileMessage(req.user.id, accessToken, body);
  }

  @Post('files')
  @UseGuards(AuthGuard)
  sendFiles(@Req() req: AuthenticatedRequest, @Body() body: MessageSendFilesInput) {
    const accessToken = extractBearerToken(req.headers.authorization);
    return this.messagesService.sendFilesMessage(req.user.id, accessToken, body);
  }

  @Get('link-preview')
  @UseGuards(AuthGuard)
  fetchLinkPreview(@Query('url') url: string) {
    return this.messagesService.fetchLinkPreview(url);
  }

  @Patch(':id/text')
  @UseGuards(AuthGuard)
  editText(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: MessageEditTextInput,
  ) {
    const accessToken = extractBearerToken(req.headers.authorization);
    return this.messagesService.editTextMessage(req.user.id, accessToken, id, body);
  }

  @Patch(':id/hidden')
  @UseGuards(AuthGuard)
  setHidden(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { orgId: string; profileId: string; isHidden: boolean },
  ) {
    return this.messagesService.setMessageHidden(req.user.id, id, body);
  }

  /** Saves or unsaves a message for the profile the caller acts as. */
  @Put(':id/saved')
  @UseGuards(AuthGuard)
  setSaved(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: MessageSavedInput,
  ) {
    const accessToken = extractBearerToken(req.headers.authorization);
    return setMessageSaved(req.user.id, accessToken, id, body);
  }

  /** "I've read this" on an announcement that asks for it. */
  @Post(':id/acknowledgement')
  @UseGuards(AuthGuard)
  acknowledge(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { orgId: string; profileId: string; acknowledged: boolean },
  ) {
    return setAcknowledgement(req.user.id, id, body);
  }

  /** Who confirmed reading it: for the poster and moderators. */
  @Get(':id/acknowledgements')
  @UseGuards(AuthGuard)
  acknowledgements(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
  ) {
    if (!orgId || !profileId)
      throw new BadRequestException('orgId and profileId are required');
    return listAcknowledgements(req.user.id, id, { orgId, profileId });
  }

  @Delete(':id')
  @UseGuards(AuthGuard)
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { orgId: string; profileId: string },
  ) {
    const accessToken = extractBearerToken(req.headers.authorization);
    return this.messagesService.deleteMessage(req.user.id, accessToken, id, body);
  }
}
