import {
  Body,
  Controller,
  Get,
  Header,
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
import { SupportService } from './support.service';

/**
 * The support queue (ADR-028 §9). Staff routes need `support.answer`; `my-requests` is the
 * requester's own view.
 */
@Controller('support')
@UseGuards(AuthGuard)
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get('requests')
  @Header('Cache-Control', 'no-store')
  queue(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('view') view?: string,
    @Query('familyId') familyId?: string,
  ) {
    return this.support.queue(req.user.id, orgId, view, familyId);
  }

  @Get('staff')
  @Header('Cache-Control', 'no-store')
  staff(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('requestId') requestId?: string,
  ) {
    return this.support.staff(req.user.id, orgId, requestId || undefined);
  }

  @Get('requests/:id')
  @Header('Cache-Control', 'no-store')
  detail(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('orgId') orgId: string,
  ) {
    return this.support.detail(req.user.id, orgId, id);
  }

  @Patch('requests/:id')
  update(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { orgId: string } & Record<string, unknown>,
  ) {
    const { orgId, ...changes } = body ?? ({} as { orgId: string });
    return this.support.update(req.user.id, orgId, id, changes);
  }

  @Post('requests/:id/notes')
  addNote(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { orgId: string; body: unknown },
  ) {
    return this.support.addNote(req.user.id, body?.orgId, id, body?.body);
  }

  @Post('requests/:id/follow')
  follow(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { orgId: string; following: unknown },
  ) {
    return this.support.follow(req.user.id, body?.orgId, id, body?.following);
  }

  @Get('my-requests')
  @Header('Cache-Control', 'no-store')
  mine(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
  ) {
    return this.support.myRequests(req.user.id, { orgId, profileId });
  }

  @Post('my-requests/:id/reopen')
  reopen(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) requestId: string,
    @Body() body: { orgId: string; profileId: string },
  ) {
    return this.support.reopenMine(req.user.id, { ...body, requestId });
  }

  @Patch('my-requests/:id')
  categorize(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) requestId: string,
    @Body() body: { orgId: string; profileId: string; category: unknown },
  ) {
    return this.support.categorizeMine(req.user.id, { ...body, requestId });
  }
}
