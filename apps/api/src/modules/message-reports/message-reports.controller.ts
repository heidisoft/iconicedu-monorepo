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
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { extractBearerToken } from '@iconicedu/api/lib/http/authenticated-request';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { MessageReportsService } from './message-reports.service';

/**
 * Reporting a message (anyone who can read it), and handling reports, which needs
 * `messages.moderate`, or `support.confidential` for confidential ones.
 */
@Controller('message-reports')
@UseGuards(AuthGuard)
export class MessageReportsController {
  constructor(private readonly reports: MessageReportsService) {}

  @Post()
  report(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.reports.report(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      body,
    );
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  queue(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('view') view?: string,
  ) {
    return this.reports.queue(req.user.id, orgId, view);
  }

  @Get('restrictions')
  @Header('Cache-Control', 'no-store')
  restrictions(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.reports.restrictions(req.user.id, orgId);
  }

  @Post('restrictions/:accountId/lift')
  @HttpCode(200)
  lift(
    @Req() req: AuthenticatedRequest,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: { orgId: string; kind: unknown },
  ) {
    return this.reports.lift(req.user.id, body?.orgId, accountId, body?.kind);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  detail(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('orgId') orgId: string,
  ) {
    return this.reports.detail(req.user.id, orgId, id);
  }

  @Post(':id/actions')
  @HttpCode(200)
  act(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { orgId: string } & Record<string, unknown>,
  ) {
    return this.reports.act(req.user.id, body?.orgId, id, body);
  }
}
