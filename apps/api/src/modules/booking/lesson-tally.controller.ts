import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { LessonTallyService } from './lesson-tally.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

class LessonTallyQueryDto {
  @Matches(DATE) from!: string;
  @Matches(DATE) to!: string;
  @IsOptional() @IsUUID() tutorProfileId?: string;
  @IsOptional() @IsUUID() familyId?: string;
}

/**
 * ADR-032 §4: lesson counts over a period. Without a filter, the caller's own
 * bookings as tutor or family; staff may filter by tutor or family.
 */
@Controller('booking/:orgId/lesson-tally')
@UseGuards(AuthGuard)
export class LessonTallyController {
  constructor(private readonly tally: LessonTallyService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: LessonTallyQueryDto,
  ) {
    return this.tally.read(req.user.id, orgId, query);
  }
}
