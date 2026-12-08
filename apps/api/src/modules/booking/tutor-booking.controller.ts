import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator';
import type { TutorAwayPeriodInput } from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { TutorBookingService } from './tutor-booking.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

class TutorCalendarQueryDto {
  @IsOptional() @Matches(DATE) weekStart?: string;
}

class TutorAvailabilityDto {
  @IsObject() availability!: Record<string, number[]>;
}

class TutorAwayPeriodDto implements TutorAwayPeriodInput {
  @IsBoolean() allDay!: boolean;
  @Matches(DATE) startDate!: string;
  @Matches(DATE) endDate!: string;
  @ValidateIf((dto: TutorAwayPeriodDto) => !dto.allDay) @Matches(TIME) startTime?: string;
  @ValidateIf((dto: TutorAwayPeriodDto) => !dto.allDay) @Matches(TIME) endTime?: string;
  @IsOptional() @IsString() @Length(0, 500) reason?: string | null;
}

/**
 * The signed-in tutor's booking readiness (TASK-037, TASK-038): their calendar
 * with existing classes as read-only busy time, their weekly availability and
 * their own away periods. Every route resolves the tutor from the session.
 */
@Controller('booking/:orgId/tutor')
@UseGuards(AuthGuard)
export class TutorBookingController {
  constructor(private readonly tutor: TutorBookingService) {}

  @Get('calendar')
  @Header('Cache-Control', 'no-store')
  calendar(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: TutorCalendarQueryDto,
  ) {
    return this.tutor.calendar(req.user.id, orgId, query.weekStart);
  }

  @Put('availability')
  @Header('Cache-Control', 'no-store')
  saveAvailability(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: TutorAvailabilityDto,
  ) {
    return this.tutor.saveAvailability(req.user.id, orgId, body.availability);
  }

  @Get('away-periods')
  @Header('Cache-Control', 'no-store')
  listAway(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.tutor.listAway(req.user.id, orgId);
  }

  @Post('away-periods/preview')
  @Header('Cache-Control', 'no-store')
  previewAway(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: TutorAwayPeriodDto,
  ) {
    return this.tutor.previewAway(req.user.id, orgId, body);
  }

  @Post('away-periods')
  @Header('Cache-Control', 'no-store')
  createAway(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: TutorAwayPeriodDto,
  ) {
    return this.tutor.createAway(req.user.id, orgId, body);
  }

  @Put('away-periods/:awayPeriodId')
  @Header('Cache-Control', 'no-store')
  updateAway(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('awayPeriodId', ParseUUIDPipe) awayPeriodId: string,
    @Body() body: TutorAwayPeriodDto,
  ) {
    return this.tutor.updateAway(req.user.id, orgId, awayPeriodId, body);
  }

  @Delete('away-periods/:awayPeriodId')
  @Header('Cache-Control', 'no-store')
  removeAway(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('awayPeriodId', ParseUUIDPipe) awayPeriodId: string,
  ) {
    return this.tutor.removeAway(req.user.id, orgId, awayPeriodId);
  }
}
