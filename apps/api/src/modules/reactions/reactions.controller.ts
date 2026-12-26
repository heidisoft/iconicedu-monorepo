import { Body, Controller, Delete, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  ReactionsService,
  type ReactionInput,
} from '@iconicedu/api/modules/reactions/reactions.service';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';

@Controller('reactions')
export class ReactionsController {
  constructor(private readonly reactionsService: ReactionsService) {}

  @Post()
  @UseGuards(AuthGuard)
  add(@Req() req: AuthenticatedRequest, @Body() body: ReactionInput) {
    return this.reactionsService.add(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      body,
    );
  }

  @Post('toggle')
  @UseGuards(AuthGuard)
  toggle(@Req() req: AuthenticatedRequest, @Body() body: ReactionInput) {
    return this.reactionsService.toggle(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      body,
    );
  }

  @Delete()
  @UseGuards(AuthGuard)
  remove(@Req() req: AuthenticatedRequest, @Body() body: ReactionInput) {
    return this.reactionsService.remove(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      body,
    );
  }
}
