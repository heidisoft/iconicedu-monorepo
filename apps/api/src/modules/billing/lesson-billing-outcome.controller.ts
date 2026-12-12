import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { readQuotedLessonBillingOutcome } from './lesson-billing-outcome.reader';
import {
  LESSON_RESOLUTION_DECISIONS,
  LessonChargesService,
  type LessonResolutionDecision,
} from './lesson-charges.service';
import { requireBillingStaff } from './require-billing-staff';

class LessonOutcomeQuery {
  @IsUUID() scheduleId!: string;
  @IsUUID() learnerProfileId!: string;
  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  occurrenceKey!: string;
}

class LessonOutcomeSweepQuery {
  @IsUUID() scheduleId!: string;
  @IsUUID() learnerProfileId!: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  after?: string;
}

class ResolveLessonDto {
  @IsUUID() enrollmentId!: string;

  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  occurrenceKey!: string;

  @IsIn(LESSON_RESOLUTION_DECISIONS) decision!: LessonResolutionDecision;

  @ValidateIf((dto: ResolveLessonDto) => dto.decision === 'delivered')
  @IsInt()
  @Min(1)
  @Max(24 * 60)
  verifiedMinutes?: number;

  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}

const SWEEP_PAGE_SIZE = 20;

@Controller('billing/:orgId/lesson-outcomes')
@UseGuards(AuthGuard)
export class LessonBillingOutcomeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly charges: LessonChargesService,
  ) {}

  /** Lessons on hold or failing to post, for staff to decide (plan §1.2). */
  @Get('attention')
  @Header('Cache-Control', 'no-store')
  attention(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.charges.listAttention(req.user.id, orgId);
  }

  /** TASK-015: pending bill adjustments and lessons failing to post. */
  @Get('adjustments')
  @Header('Cache-Control', 'no-store')
  adjustments(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.charges.listAdjustments(req.user.id, orgId);
  }

  /** Staff resolve a lesson on hold; it posts once the 60-second undo window closes. */
  @Post('resolutions')
  resolve(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: ResolveLessonDto,
  ) {
    return this.charges.resolve(req.user.id, orgId, {
      ...body,
      occurrenceKey: new Date(body.occurrenceKey),
    });
  }

  @Get('shadow-sweep')
  @Header('Cache-Control', 'no-store')
  async sweep(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: LessonOutcomeSweepQuery,
  ) {
    await requireBillingStaff(req.user.id, orgId, 'billing.close');
    const after = query.after ? new Date(query.after) : null;
    if (after && !Number.isFinite(after.getTime())) {
      throw new BadRequestException('Invalid sweep cursor');
    }
    const now = new Date();
    const { scheduleId, learnerProfileId } = query;
    const candidates = await this.prisma.$queryRaw<Array<{ occurrenceKey: Date }>>`
      select distinct completion.occurrence_key as "occurrenceKey"
        from public.class_session_completions completion
        join public.class_schedules schedule
          on schedule.org_id = completion.org_id and schedule.id = completion.schedule_id
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = schedule.org_id
         and enrollment.classroom_id = schedule.source_learning_space_id
       where completion.org_id = ${orgId}::uuid
         and completion.schedule_id = ${scheduleId}::uuid
         and enrollment.learner_profile_id = ${learnerProfileId}::uuid
         and completion.profile_id in (enrollment.learner_profile_id, enrollment.tutor_profile_id)
         and completion.deleted_at is null
         and completion.occurrence_key <= ${now}::timestamptz
         and (${after}::timestamptz is null or completion.occurrence_key > ${after}::timestamptz)
       order by "occurrenceKey"
       limit ${SWEEP_PAGE_SIZE + 1}
    `;
    const page = candidates.slice(0, SWEEP_PAGE_SIZE);
    const results = [];
    for (const { occurrenceKey } of page) {
      const preview = await readQuotedLessonBillingOutcome(
        this.prisma,
        { orgId, scheduleId, learnerProfileId, occurrenceKey },
        now,
      );
      results.push({ occurrenceKey, preview });
    }
    return {
      results,
      nextAfter: candidates.length > SWEEP_PAGE_SIZE ? page.at(-1)!.occurrenceKey : null,
    };
  }

  @Get('preview')
  @Header('Cache-Control', 'no-store')
  async preview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: LessonOutcomeQuery,
  ) {
    await requireBillingStaff(req.user.id, orgId, 'billing.view');
    const occurrenceKey = new Date(query.occurrenceKey);
    if (!Number.isFinite(occurrenceKey.getTime())) {
      throw new BadRequestException('Invalid occurrence timestamp');
    }
    const result = await readQuotedLessonBillingOutcome(
      this.prisma,
      {
        orgId,
        scheduleId: query.scheduleId,
        learnerProfileId: query.learnerProfileId,
        occurrenceKey,
      },
      new Date(),
    );
    if (!result) throw new NotFoundException('Quoted lesson occurrence not found');
    return result;
  }
}
