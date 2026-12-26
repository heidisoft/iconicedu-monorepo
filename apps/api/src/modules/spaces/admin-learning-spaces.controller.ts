import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';
import { AdminClassroomsReadService } from '@iconicedu/api/modules/spaces/admin-classrooms-read.service';
import {
  LearningSpaceLifecycleService,
  parseLearningSpaceLifecycleInput,
} from '@iconicedu/api/modules/spaces/learning-space-lifecycle.service';
import { LearningSpaceWriteService } from '@iconicedu/api/modules/spaces/learning-space-write.service';
import { parseLearningSpaceWriteInput } from '@iconicedu/api/modules/spaces/learning-space-write.dto';

@Controller('admin/learning-spaces')
export class AdminLearningSpacesController {
  constructor(
    private readonly lifecycle: LearningSpaceLifecycleService,
    private readonly writes: LearningSpaceWriteService,
    private readonly reads: AdminClassroomsReadService,
  ) {}

  /** The Classrooms list (`classrooms.view`, from the role or a team: ADR-037). */
  @Get()
  @UseGuards(AuthGuard)
  list(@Req() req: AuthenticatedRequest, @Query('orgId', ParseUUIDPipe) orgId: string) {
    return this.reads.list(req.user.id, orgId);
  }

  /** One classroom's page (`classrooms.view` on it). */
  @Get(':learningSpaceId')
  @UseGuards(AuthGuard)
  detail(
    @Req() req: AuthenticatedRequest,
    @Param('learningSpaceId', ParseUUIDPipe) learningSpaceId: string,
    @Query('orgId') orgId: string | undefined,
  ) {
    if (!orgId) throw new BadRequestException('orgId is required');
    return this.reads.detail(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      orgId,
      learningSpaceId,
    );
  }

  /** Creates a classroom (`classrooms.create`). */
  @Post()
  @UseGuards(AuthGuard)
  create(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.writes.create(
      req.user.id,
      parseLearningSpaceWriteInput(body, { requireSchedules: true }),
    );
  }

  /** Edits a classroom (`classrooms.update`; `classrooms.schedule` with schedules). */
  @Put(':learningSpaceId')
  @UseGuards(AuthGuard)
  update(
    @Req() req: AuthenticatedRequest,
    @Param('learningSpaceId', ParseUUIDPipe) learningSpaceId: string,
    @Body() body: unknown,
  ) {
    return this.writes.update(
      req.user.id,
      learningSpaceId,
      parseLearningSpaceWriteInput(body, { requireSchedules: false }),
    );
  }

  @Post(':learningSpaceId/archive')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  archive(
    @Req() req: AuthenticatedRequest,
    @Param('learningSpaceId') learningSpaceId: string,
    @Body() body: unknown,
  ) {
    return this.lifecycle.run(
      'archive',
      req.user.id,
      parseLearningSpaceLifecycleInput(learningSpaceId, body),
    );
  }

  @Post(':learningSpaceId/restore')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  restore(
    @Req() req: AuthenticatedRequest,
    @Param('learningSpaceId') learningSpaceId: string,
    @Body() body: unknown,
  ) {
    return this.lifecycle.run(
      'restore',
      req.user.id,
      parseLearningSpaceLifecycleInput(learningSpaceId, body),
    );
  }

  @Delete(':learningSpaceId')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('learningSpaceId') learningSpaceId: string,
    @Body() body: unknown,
  ) {
    return this.lifecycle.run(
      'delete',
      req.user.id,
      parseLearningSpaceLifecycleInput(learningSpaceId, body),
    );
  }
}
