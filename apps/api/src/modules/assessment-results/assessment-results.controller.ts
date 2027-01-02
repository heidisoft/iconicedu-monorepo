import { Body, Controller, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { AssessmentResultsService } from './assessment-results.service';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { AuthService } from '@iconicedu/api/modules/auth/auth.service';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import {
  requireAssessmentSessionAccess,
  requireAssessmentSessionManager,
} from '@iconicedu/api/modules/assessments/assessment-access';

type OptionalAuthRequest = { headers: { authorization?: string } };

@Controller('assessment-results')
export class AssessmentResultsController {
  constructor(
    private readonly service: AssessmentResultsService,
    private readonly authService: AuthService,
  ) {}

  @Get('session/:sessionId')
  async getResult(
    @Req() req: OptionalAuthRequest,
    @Param('sessionId') sessionId: string,
  ) {
    await this.requireSessionAccess(req, sessionId);
    return this.service.getResult(sessionId);
  }

  @Get('session/:sessionId/reports/:type')
  async getReport(
    @Req() req: OptionalAuthRequest,
    @Param('sessionId') sessionId: string,
    @Param('type') type: 'parent' | 'tutor' | 'learning-plan',
  ) {
    await this.requireSessionAccess(req, sessionId);
    return this.service.getReport(sessionId, type);
  }

  @Post('session/:sessionId/compute')
  async computeResult(
    @Req() req: OptionalAuthRequest,
    @Param('sessionId') sessionId: string,
  ) {
    await this.requireSessionAccess(req, sessionId);
    return this.service.computeResult(sessionId);
  }

  @Put('session/:sessionId/grade/:itemId')
  @UseGuards(AuthGuard)
  async gradeItem(
    @Req() req: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
    @Param('itemId') itemId: string,
    @Body() body: { score: number },
  ) {
    await requireAssessmentSessionManager(req.user.id, sessionId, 'assessments.grade');
    return this.service.gradeItem(sessionId, itemId, body.score);
  }

  /**
   * Results of a profile-bound session are only for the learner, their
   * guardian, or the org's assessment managers; anonymous public-link sessions
   * stay reachable by session id.
   */
  private async requireSessionAccess(req: OptionalAuthRequest, sessionId: string) {
    const user = await this.authService.verifyAuthorizationHeader(
      req.headers.authorization,
    );
    await requireAssessmentSessionAccess(user?.id, sessionId);
  }
}
