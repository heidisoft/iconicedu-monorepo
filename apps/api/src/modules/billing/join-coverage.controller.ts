import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { JoinCoverageService } from './join-coverage.service';

class CoverageQuery {
  @IsUUID() channelId!: string;
  @IsUUID() learnerProfileId!: string;
}

class LessonOverrideDto {
  @IsISO8601() occurrenceKey!: string;
  @IsString() @Length(3, 1000) reason!: string;
}

class AllowanceOverrideDto {
  @IsOptional() @IsUUID() enrollmentId?: string;
  @IsOptional() @IsUUID() familyId?: string;
  @IsInt() @Min(0) @Max(8) allowanceWeeks!: number;
  @IsString() @Length(3, 1000) reason!: string;
}

/** TASK-032 (REQ-021): pay-before-join state and staff overrides. */
@Controller('billing/:orgId')
@UseGuards(AuthGuard)
export class JoinCoverageController {
  constructor(private readonly coverage: JoinCoverageService) {}

  /** What the join screen shows: covered, within the allowance, or payment needed. */
  @Get('join-coverage')
  @Header('Cache-Control', 'no-store')
  joinCoverage(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: CoverageQuery,
  ) {
    return this.coverage.forViewer(
      req.user.id,
      orgId,
      query.channelId,
      query.learnerProfileId,
    );
  }

  @Post('enrollments/:enrollmentId/join-override')
  overrideLesson(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: LessonOverrideDto,
  ) {
    return this.coverage.overrideLesson(req.user.id, orgId, enrollmentId, body);
  }

  @Post('allowance-overrides')
  overrideAllowance(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: AllowanceOverrideDto,
  ) {
    return this.coverage.overrideAllowance(req.user.id, orgId, body);
  }
}
