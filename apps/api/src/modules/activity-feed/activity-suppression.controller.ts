import {
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type {
  DeleteActivityVerbSuppressionRuleInput,
  UpsertActivityVerbSuppressionRuleInput,
} from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { ActivitySuppressionService } from '@iconicedu/api/modules/activity-feed/activity-suppression.service';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';

/** Admin › Settings › Activity: which verbs stay out of the feed (ADR-038 phase 2). */
@Controller('admin/activity/suppression')
@UseGuards(AuthGuard)
export class ActivitySuppressionController {
  constructor(private readonly suppression: ActivitySuppressionService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.suppression.list(req.user.id, orgId);
  }

  @Post()
  upsert(
    @Req() req: AuthenticatedRequest,
    @Body() body: UpsertActivityVerbSuppressionRuleInput,
  ) {
    return this.suppression.upsert(req.user.id, body);
  }

  @Delete()
  remove(
    @Req() req: AuthenticatedRequest,
    @Body() body: DeleteActivityVerbSuppressionRuleInput,
  ) {
    return this.suppression.remove(req.user.id, body);
  }
}
