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
import { AddOnGuard, RequiresAddOn } from '@iconicedu/api/lib/org/add-ons';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { CommunityService } from './community.service';

/**
 * A person's own side of the community, and the moderators' side, which needs
 * `community.moderate`.
 */
@Controller('community')
// ADR-040 §8: 404 while the organization has Community channels off.
@UseGuards(AuthGuard, AddOnGuard)
@RequiresAddOn('community_channels')
export class CommunityController {
  constructor(private readonly community: CommunityService) {}

  @Get('me')
  @Header('Cache-Control', 'no-store')
  mine(
    @Req() req: AuthenticatedRequest,
    @Query('orgId') orgId: string,
    @Query('profileId') profileId: string,
  ) {
    return this.community.mine(req.user.id, orgId, profileId);
  }

  @Post('held-posts/:id/withdraw')
  @HttpCode(200)
  withdraw(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { orgId?: unknown; profileId?: unknown },
  ) {
    return this.community.withdrawPost(req.user.id, id, body);
  }

  @Post('publications/:id/answer')
  @HttpCode(200)
  answer(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { orgId?: unknown; profileId?: unknown; agree?: unknown },
  ) {
    return this.community.answerPublication(req.user.id, id, body);
  }

  @Post('blocks')
  @HttpCode(200)
  block(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.community.block(req.user.id, body);
  }

  @Post('blocks/remove')
  @HttpCode(200)
  unblock(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.community.unblock(req.user.id, body);
  }

  @Get('admin')
  @Header('Cache-Control', 'no-store')
  overview(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.community.overview(req.user.id, orgId);
  }

  @Post('admin/held-posts/:id')
  @HttpCode(200)
  decide(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { orgId: string },
  ) {
    return this.community.decide(req.user.id, body?.orgId, id, body);
  }

  @Get('admin/threads/:messageId')
  @Header('Cache-Control', 'no-store')
  draft(
    @Req() req: AuthenticatedRequest,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Query('orgId') orgId: string,
  ) {
    return this.community.draft(req.user.id, orgId, messageId);
  }

  @Post('admin/publications')
  @HttpCode(200)
  publish(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.community.publish(req.user.id, body);
  }

  @Post('admin/publications/:id/withdraw')
  @HttpCode(200)
  unpublish(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { orgId: string },
  ) {
    return this.community.unpublish(req.user.id, body?.orgId, id);
  }
}

/** Reviewed copies for signed-out visitors. Never cached: a withdrawn yes counts at once. */
@Controller('community-pages')
export class CommunityPagesController {
  constructor(private readonly community: CommunityService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list() {
    return (await this.community.pages()).map(({ slug, publishedAt }) => ({
      slug,
      publishedAt,
    }));
  }

  @Get(':slug')
  @Header('Cache-Control', 'no-store')
  page(@Param('slug') slug: string) {
    return this.community.page(slug);
  }
}
