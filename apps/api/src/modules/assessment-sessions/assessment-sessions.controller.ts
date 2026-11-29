import { Body, Controller, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { AssessmentSessionsService } from './assessment-sessions.service';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthService } from '@iconicedu/api/modules/auth/auth.service';
import { requireAssessmentSessionAccess } from '@iconicedu/api/modules/assessments/assessment-access';

type OptionalAuthRequest = Request & {
  headers: { authorization?: string };
  user?: { id?: string };
};

@Controller('assessment-sessions')
export class AssessmentSessionsController {
  constructor(
    private readonly service: AssessmentSessionsService,
    private readonly authService: AuthService,
  ) {}

  @Post()
  async startSession(
    @Req() req: OptionalAuthRequest,
    @Body()
    body: {
      deliveryId: string;
      profileId?: string;
      anonName?: string;
      anonEmail?: string;
      accessToken?: string;
    },
  ) {
    return this.service.startSession({
      ...body,
      actorAuthUserId: await this.getOptionalAuthUserId(req),
    });
  }

  @Get('my')
  @UseGuards(AuthGuard)
  getMySessions(@Req() req: AuthenticatedRequest) {
    return this.service.getMySessions(req.user.id);
  }

  @Get(':id')
  async getSession(@Req() req: OptionalAuthRequest, @Param('id') id: string) {
    await this.requireSessionAccess(req, id);
    return this.service.getSession(id);
  }

  @Put(':id/response')
  async saveResponse(
    @Req() req: OptionalAuthRequest,
    @Param('id') sessionId: string,
    @Body()
    body: {
      itemId: string;
      responseData: unknown;
      isFlagged?: boolean;
      timeSpentSeconds?: number;
    },
  ) {
    await this.requireSessionAccess(req, sessionId);
    return this.service.saveResponse(sessionId, body);
  }

  @Post(':id/submit')
  async submitSession(@Req() req: OptionalAuthRequest, @Param('id') sessionId: string) {
    await this.requireSessionAccess(req, sessionId);
    return this.service.submitSession(sessionId);
  }

  /** Profile-bound sessions need a verified caller who may act for the learner. */
  private async requireSessionAccess(req: OptionalAuthRequest, sessionId: string) {
    await requireAssessmentSessionAccess(
      await this.getOptionalAuthUserId(req),
      sessionId,
    );
  }

  /** Signed-in users are optional here, but a claimed identity must be verified. */
  private async getOptionalAuthUserId(
    req: OptionalAuthRequest,
  ): Promise<string | undefined> {
    const user = await this.authService.verifyAuthorizationHeader(
      req.headers.authorization,
    );
    return user?.id;
  }
}
