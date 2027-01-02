import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  CHECKOUT_UIS,
  LESSON_PROPOSAL_NOTE_MAX,
  type AcceptLessonProposalPayload,
  type CheckoutUi,
  type CreateLessonProposalPayload,
  type DeclineLessonProposalPayload,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { LessonProposalsService } from './lesson-proposals.service';

const INSTANT = /T.*(?:Z|[+-]\d{2}:\d{2})$/;
const OPERATION_KEY = /^[\w:.-]+$/;

class CreateLessonProposalDto implements CreateLessonProposalPayload {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsISO8601({ strict: true }, { each: true })
  @Matches(INSTANT, { each: true })
  startAts!: string[];
  @IsOptional() @IsString() @MaxLength(LESSON_PROPOSAL_NOTE_MAX) note?: string;
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
}

class AcceptLessonProposalDto implements AcceptLessonProposalPayload {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  timeIds!: string[];
  @IsString() @MaxLength(300) returnPath!: string;
  @IsOptional() @IsIn(CHECKOUT_UIS) ui?: CheckoutUi;
}

class DeclineLessonProposalDto implements DeclineLessonProposalPayload {
  @IsOptional() @IsString() @MaxLength(LESSON_PROPOSAL_NOTE_MAX) reason?: string;
}

/** ADR-032: the signed-in tutor's extra-lesson proposals. */
@Controller('booking/:orgId/tutor/lesson-proposals')
@UseGuards(AuthGuard)
export class TutorLessonProposalsController {
  constructor(private readonly proposals: LessonProposalsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.proposals.tutorList(req.user.id, orgId);
  }

  @Get('enrollments/:enrollmentId/options')
  @Header('Cache-Control', 'no-store')
  options(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
  ) {
    return this.proposals.tutorOptions(req.user.id, orgId, enrollmentId);
  }

  @Post('enrollments/:enrollmentId')
  propose(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: CreateLessonProposalDto,
  ) {
    return this.proposals.propose(req.user.id, orgId, enrollmentId, body);
  }

  @Post(':proposalId/withdraw')
  withdraw(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('proposalId', ParseUUIDPipe) proposalId: string,
  ) {
    return this.proposals.withdrawByTutor(req.user.id, orgId, proposalId);
  }
}

/** ADR-032: a family answers the tutor's proposals. */
@Controller('booking/:orgId/families/:familyId/lesson-proposals')
@UseGuards(AuthGuard)
export class FamilyLessonProposalsController {
  constructor(private readonly proposals: LessonProposalsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.proposals.familyList(req.user.id, orgId, familyId);
  }

  @Post(':proposalId/accept')
  accept(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('proposalId', ParseUUIDPipe) proposalId: string,
    @Body() body: AcceptLessonProposalDto,
  ) {
    return this.proposals.accept(req.user.id, orgId, familyId, proposalId, body);
  }

  @Post(':proposalId/decline')
  decline(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('proposalId', ParseUUIDPipe) proposalId: string,
    @Body() body: DeclineLessonProposalDto,
  ) {
    return this.proposals.decline(req.user.id, orgId, familyId, proposalId, body);
  }
}

/** ADR-032: billing staff review proposals when the academy asks them to. */
@Controller('booking/:orgId/admin/lesson-proposals')
@UseGuards(AuthGuard)
export class StaffLessonProposalsController {
  constructor(private readonly proposals: LessonProposalsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.proposals.staffList(req.user.id, orgId);
  }

  @Post(':proposalId/approve')
  approve(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('proposalId', ParseUUIDPipe) proposalId: string,
  ) {
    return this.proposals.approve(req.user.id, orgId, proposalId);
  }

  @Post(':proposalId/decline')
  decline(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('proposalId', ParseUUIDPipe) proposalId: string,
    @Body() body: DeclineLessonProposalDto,
  ) {
    return this.proposals.staffDecline(req.user.id, orgId, proposalId, body);
  }
}
