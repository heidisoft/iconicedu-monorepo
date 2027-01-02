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
import { Transform } from 'class-transformer';
import {
  IsArray,
  ArrayMaxSize,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ATTENDANCE_CORRECTIONS,
  ENROLLMENT_CHANGE_KINDS,
  LESSON_CANCELLED_BY,
  LESSON_REASON_MAX,
  type ApplyEnrollmentChangePayload,
  type BookExtraLessonPayload,
  type StaffBookExtraLessonPayload,
  type AttendanceCorrection,
  type CancelLessonPayload,
  type ConfirmFamilySkipPayload,
  type ConfirmFamilyReschedulePayload,
  type CorrectAttendancePayload,
  type EnforcePastDueDecisionPayload,
  type EnrollmentChangeInput,
  type EnrollmentChangeKind,
  type LessonCancelledBy,
  type RecordSessionAttendancePayload,
  type ScheduleMakeUpPayload,
  type TutorCancelLessonPayload,
  type TutorRescheduleLessonPayload,
  type UndoSessionAttendancePayload,
} from '@iconicedu/shared-types';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { EnrollmentChangesService } from './enrollment-changes.service';
import { ExtraLessonsService } from './extra-lessons.service';
import { LessonChangesService } from './lesson-changes.service';
import { PastDueEnforcementService } from './past-due-enforcement.service';
import { SessionAttendanceService } from './session-attendance.service';
import { StaffSessionsService } from './staff-sessions.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /T.*(?:Z|[+-]\d{2}:\d{2})$/;
/** An id as Postgres reads it: demo data has ids without a version. */
const RECORD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const OPERATION_KEY = /^[\w:.-]+$/;

export class FamilySkipQuery {
  @IsISO8601({ strict: true }) @Matches(INSTANT) occurrenceKey!: string;
}

export class ConfirmFamilySkipDto
  extends FamilySkipQuery
  implements ConfirmFamilySkipPayload
{
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
  @IsBoolean() expectedBillable!: boolean;
  @IsOptional() @IsBoolean() expectedUsesAllowance?: boolean;
  @IsOptional() @IsString() @MaxLength(LESSON_REASON_MAX) reason?: string;
}

export class BookExtraLessonDto implements BookExtraLessonPayload {
  @IsISO8601({ strict: true }) @Matches(INSTANT) startAt!: string;
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
}

class StaffBookExtraLessonDto
  extends BookExtraLessonDto
  implements StaffBookExtraLessonPayload
{
  @IsString() @Length(3, 1000) reason!: string;
}

export class ConfirmFamilyRescheduleDto
  extends FamilySkipQuery
  implements ConfirmFamilyReschedulePayload
{
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
  @IsISO8601({ strict: true }) @Matches(INSTANT) startAt!: string;
  @IsOptional() @IsBoolean() expectedUsesAllowance?: boolean;
}

export class TutorCancelLessonDto
  extends FamilySkipQuery
  implements TutorCancelLessonPayload
{
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
  @IsString() @Length(3, 500) reason!: string;
}

export class TutorRescheduleLessonDto
  extends TutorCancelLessonDto
  implements TutorRescheduleLessonPayload
{
  @IsISO8601({ strict: true }) @Matches(INSTANT) startAt!: string;
  @IsOptional() @IsBoolean() expectedOutsideAvailability?: boolean;
}

export class TutorRescheduleCheckQuery extends FamilySkipQuery {
  @IsISO8601({ strict: true }) @Matches(INSTANT) startAt!: string;
}

/** The signed-in person's upcoming lessons they may change, as a family or as the tutor. */
@Controller('booking/:orgId/my-lessons')
@UseGuards(AuthGuard)
export class MyLessonsController {
  constructor(private readonly lessons: LessonChangesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.lessons.listMyLessons(req.user.id, orgId);
  }
}

/** The classroom's tutor cancels or moves one lesson; the family is never charged for it. */
@Controller('booking/:orgId/tutor/enrollments/:enrollmentId/lessons')
@UseGuards(AuthGuard)
export class TutorLessonChangesController {
  constructor(private readonly lessons: LessonChangesService) {}

  @Get('reschedule-options')
  @Header('Cache-Control', 'no-store')
  rescheduleOptions(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Query() query: FamilySkipQuery,
  ) {
    return this.lessons.listTutorRescheduleOptions(
      req.user.id,
      orgId,
      enrollmentId,
      query.occurrenceKey,
    );
  }

  @Get('reschedule-check')
  @Header('Cache-Control', 'no-store')
  rescheduleCheck(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Query() query: TutorRescheduleCheckQuery,
  ) {
    return this.lessons.checkTutorReschedule(
      req.user.id,
      orgId,
      enrollmentId,
      query.occurrenceKey,
      query.startAt,
    );
  }

  @Post('cancel')
  cancel(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: TutorCancelLessonDto,
  ) {
    return this.lessons.confirmTutorCancel(req.user.id, orgId, enrollmentId, body);
  }

  @Post('reschedule')
  reschedule(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: TutorRescheduleLessonDto,
  ) {
    return this.lessons.confirmTutorReschedule(req.user.id, orgId, enrollmentId, body);
  }
}

class UseIntroductoryGuaranteeDto {
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
}

/** The introductory offer's "not a fit" guarantee (ADR-017). */
@Controller('booking/:orgId/families/:familyId/enrollments/:enrollmentId/guarantee')
@UseGuards(AuthGuard)
export class IntroductoryGuaranteeController {
  constructor(private readonly changes: EnrollmentChangesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  preview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
  ) {
    return this.changes.previewIntroductoryGuarantee(
      req.user.id,
      orgId,
      familyId,
      enrollmentId,
    );
  }

  @Post()
  use(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: UseIntroductoryGuaranteeDto,
  ) {
    return this.changes.useIntroductoryGuarantee(
      req.user.id,
      orgId,
      familyId,
      enrollmentId,
      body.operationKey,
    );
  }
}

@Controller('booking/:orgId/families/:familyId/enrollments/:enrollmentId/lessons')
@UseGuards(AuthGuard)
export class FamilyLessonChangesController {
  constructor(private readonly lessons: LessonChangesService) {}

  @Get('make-ups')
  @Header('Cache-Control', 'no-store')
  makeUps(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
  ) {
    return this.lessons.listFamilyMakeUps(req.user.id, orgId, familyId, enrollmentId);
  }

  @Get('upcoming')
  @Header('Cache-Control', 'no-store')
  upcoming(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
  ) {
    return this.lessons.listFamilyUpcomingLessons(
      req.user.id,
      orgId,
      familyId,
      enrollmentId,
    );
  }

  @Get('reschedule-options')
  @Header('Cache-Control', 'no-store')
  rescheduleOptions(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Query() query: FamilySkipQuery,
  ) {
    return this.lessons.listFamilyRescheduleOptions(
      req.user.id,
      orgId,
      familyId,
      enrollmentId,
      query.occurrenceKey,
    );
  }

  @Get('reschedule-preview')
  @Header('Cache-Control', 'no-store')
  previewMove(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Query() query: FamilySkipQuery,
  ) {
    return this.lessons.previewFamilyMove(
      req.user.id,
      orgId,
      familyId,
      enrollmentId,
      query.occurrenceKey,
    );
  }

  @Post('skip')
  skip(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: ConfirmFamilySkipDto,
  ) {
    return this.lessons.confirmSkip(req.user.id, orgId, familyId, enrollmentId, body);
  }

  @Post('reschedule')
  reschedule(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: ConfirmFamilyRescheduleDto,
  ) {
    return this.lessons.confirmFamilyReschedule(
      req.user.id,
      orgId,
      familyId,
      enrollmentId,
      body,
    );
  }

  @Get('skip-preview')
  @Header('Cache-Control', 'no-store')
  previewSkip(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Query() query: FamilySkipQuery,
  ) {
    return this.lessons.previewSkip(
      req.user.id,
      orgId,
      familyId,
      enrollmentId,
      query.occurrenceKey,
    );
  }
}

class EnforcePastDueDto implements EnforcePastDueDecisionPayload {
  @IsIn(['pause', 'release']) decision!: 'pause' | 'release';
  @IsString() @Length(3, 1000) reason!: string;
  @IsOptional() @Matches(DATE) resumeOn?: string;
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
}

class CancelLessonDto implements CancelLessonPayload {
  @IsISO8601({ strict: true }) @Matches(INSTANT) occurrenceKey!: string;
  @IsIn(LESSON_CANCELLED_BY) cancelledBy!: LessonCancelledBy;
  @IsString() @Length(3, 1000) reason!: string;
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
  @IsOptional() @IsBoolean() expectedBillable?: boolean;
}

/** One calendar session as staff change it from a tile or the calendar (`classrooms.schedule`). */
/** ADR-025: one-off extra lessons on a weekly class, booked by the family. */
@Controller('booking/:orgId/families/:familyId/enrollments/:enrollmentId/extra-lessons')
@UseGuards(AuthGuard)
export class FamilyExtraLessonsController {
  constructor(private readonly extra: ExtraLessonsService) {}

  @Get('options')
  @Header('Cache-Control', 'no-store')
  options(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
  ) {
    return this.extra.options(req.user.id, orgId, familyId, enrollmentId);
  }

  @Post()
  book(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: BookExtraLessonDto,
  ) {
    return this.extra.book(req.user.id, orgId, familyId, enrollmentId, body);
  }
}

/** ADR-025: billing staff book an extra lesson for the family. */
@Controller('booking/:orgId/admin/enrollments/:enrollmentId/extra-lessons')
@UseGuards(AuthGuard)
export class StaffExtraLessonsController {
  constructor(private readonly extra: ExtraLessonsService) {}

  @Get('options')
  @Header('Cache-Control', 'no-store')
  options(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
  ) {
    return this.extra.staffOptions(req.user.id, orgId, enrollmentId);
  }

  @Post()
  book(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: StaffBookExtraLessonDto,
  ) {
    return this.extra.staffBook(req.user.id, orgId, enrollmentId, body);
  }
}

@Controller('booking/:orgId/admin/sessions/:scheduleId')
@UseGuards(AuthGuard)
export class StaffSessionsController {
  constructor(private readonly sessions: StaffSessionsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Query() query: FamilySkipQuery,
  ) {
    return this.sessions.read(req.user.id, orgId, scheduleId, query.occurrenceKey);
  }
}

class CorrectAttendanceDto implements CorrectAttendancePayload {
  @IsISO8601({ strict: true }) @Matches(INSTANT) occurrenceKey!: string;
  @IsIn(ATTENDANCE_CORRECTIONS) correction!: AttendanceCorrection;
  @IsOptional() @IsInt() @Min(1) @Max(600) verifiedMinutes?: number;
  @IsString() @Length(3, 1000) reason!: string;
}

class MakeUpDto implements ScheduleMakeUpPayload {
  @IsISO8601({ strict: true }) @Matches(INSTANT) occurrenceKey!: string;
  @IsISO8601({ strict: true }) @Matches(INSTANT) startAt!: string;
  @IsISO8601({ strict: true }) @Matches(INSTANT) endAt!: string;
  @IsString() @Length(3, 1000) reason!: string;
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
}

class EnrollmentChangeQuery implements EnrollmentChangeInput {
  @IsIn(ENROLLMENT_CHANGE_KINDS) kind!: EnrollmentChangeKind;
  @Matches(DATE) effectiveFrom!: string;
  @IsOptional() @IsUUID() tutorProfileId?: string;
  @IsOptional() @IsUUID() subjectId?: string;
  @IsOptional() @IsUUID() billingFamilyId?: string;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  applyNewRate?: boolean;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  endClassPay?: boolean;
  @IsOptional() @IsISO8601({ strict: true }) @Matches(INSTANT) newStartAt?: string;
  @IsOptional() @IsISO8601({ strict: true }) @Matches(INSTANT) newEndAt?: string;
  @IsOptional() @Matches(DATE) resumeOn?: string;
  @IsOptional() @IsIn(['refund', 'keep']) creditChoice?: 'refund' | 'keep';
}

class ApplyEnrollmentChangeDto
  extends EnrollmentChangeQuery
  implements ApplyEnrollmentChangePayload
{
  @IsString() @Length(3, 1000) reason!: string;
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
}

/**
 * TASK-014 and TASK-016: staff lesson and classroom changes. Every route
 * needs the organization's billing permission (checked in the services).
 */
export class RecordSessionAttendanceDto implements RecordSessionAttendancePayload {
  @Matches(RECORD_ID) scheduleId!: string;
  @IsISO8601({ strict: true }) @Matches(INSTANT) occurrenceKey!: string;
  @IsIn(ATTENDANCE_CORRECTIONS) outcome!: AttendanceCorrection;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @Matches(RECORD_ID, { each: true })
  absentEnrollmentIds?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(600) verifiedMinutes?: number;
  @IsOptional() @IsString() @Length(3, 500) reason?: string;
}

export class UndoSessionAttendanceDto implements UndoSessionAttendancePayload {
  @IsUUID() decisionId!: string;
}

export class SessionAttendanceBillingQuery {
  @IsOptional() @Matches(RECORD_ID) classroomId?: string;
  /** With a class: how far back its lessons are shown. */
  @IsOptional() @IsISO8601({ strict: true }) @Matches(INSTANT) since?: string;
}

/** Staff record what happened at a finished session, from Completed sessions. */
@Controller('booking/:orgId/admin/attendance')
@UseGuards(AuthGuard)
export class SessionAttendanceController {
  constructor(private readonly attendance: SessionAttendanceService) {}

  @Get('billing')
  @Header('Cache-Control', 'no-store')
  billing(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: SessionAttendanceBillingQuery,
  ) {
    return this.attendance.billing(req.user.id, orgId, query);
  }

  @Post()
  record(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: RecordSessionAttendanceDto,
  ) {
    return this.attendance.record(req.user.id, orgId, body);
  }

  @Post('undo')
  async undo(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: UndoSessionAttendanceDto,
  ) {
    await this.attendance.undo(req.user.id, orgId, body.decisionId);
    return { success: true };
  }
}

@Controller('booking/:orgId/admin/enrollments/:enrollmentId')
@UseGuards(AuthGuard)
export class LessonChangesController {
  constructor(
    private readonly lessons: LessonChangesService,
    private readonly changes: EnrollmentChangesService,
    private readonly pastDue: PastDueEnforcementService,
  ) {}

  @Post('lessons/cancel')
  cancel(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: CancelLessonDto,
  ) {
    return this.lessons.cancel(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      orgId,
      enrollmentId,
      body,
    );
  }

  @Post('lessons/attendance')
  correctAttendance(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: CorrectAttendanceDto,
  ) {
    return this.lessons.correctAttendance(req.user.id, orgId, enrollmentId, body);
  }

  @Post('lessons/make-up')
  makeUp(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: MakeUpDto,
  ) {
    return this.lessons.scheduleMakeUp(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      orgId,
      enrollmentId,
      body,
    );
  }

  @Get('changes/preview')
  @Header('Cache-Control', 'no-store')
  preview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Query() query: EnrollmentChangeQuery,
  ) {
    return this.changes.preview(req.user.id, orgId, enrollmentId, query);
  }

  /** TASK-017: pause or release a past-due classroom, in the schedule too. */
  @Post('past-due')
  enforcePastDue(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: EnforcePastDueDto,
  ) {
    return this.pastDue.enforce(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      orgId,
      enrollmentId,
      body,
    );
  }

  @Post('changes')
  apply(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: ApplyEnrollmentChangeDto,
  ) {
    return this.changes.apply(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      orgId,
      enrollmentId,
      body,
    );
  }
}
