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
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  CLASS_OFFER_NAME_HINT_MAX,
  CLASS_OFFER_NOTE_MAX,
  type ChooseClassOfferChildPayload,
  type ClassOfferTimesQuery,
  type CreateClassOfferPayload,
  type DeclineClassOfferPayload,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { ClassOffersService } from './class-offers.service';

const INSTANT = /T.*(?:Z|[+-]\d{2}:\d{2})$/;
const OPERATION_KEY = /^[\w:.-]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class ClassOfferTimesDto implements ClassOfferTimesQuery {
  @IsUUID() familyId!: string;
  @IsUUID() subjectId!: string;
  @IsString() @Length(1, 100) gradeId!: string;
  @Matches(DATE) weekStart!: string;
}

class CreateClassOfferDto implements CreateClassOfferPayload {
  @IsUUID() familyId!: string;
  @IsUUID() subjectId!: string;
  @IsString() @Length(1, 100) gradeId!: string;
  @IsISO8601({ strict: true }) @Matches(INSTANT) firstLessonAt!: string;
  @IsOptional() @IsString() @MaxLength(CLASS_OFFER_NAME_HINT_MAX) childNameHint?: string;
  @IsOptional() @IsString() @MaxLength(CLASS_OFFER_NOTE_MAX) note?: string;
  @IsString() @Length(8, 200) @Matches(OPERATION_KEY) operationKey!: string;
}

class ChooseClassOfferChildDto implements ChooseClassOfferChildPayload {
  @IsUUID() learnerProfileId!: string;
}

class DeclineClassOfferDto implements DeclineClassOfferPayload {
  @IsOptional() @IsString() @MaxLength(CLASS_OFFER_NOTE_MAX) reason?: string;
}

/** ADR-032 §7: the signed-in tutor's new class offers. */
@Controller('booking/:orgId/tutor/class-offers')
@UseGuards(AuthGuard)
export class TutorClassOffersController {
  constructor(private readonly offers: ClassOffersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.offers.tutorList(req.user.id, orgId);
  }

  @Get('times')
  @Header('Cache-Control', 'no-store')
  times(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: ClassOfferTimesDto,
  ) {
    return this.offers.tutorTimes(req.user.id, orgId, query);
  }

  @Post()
  offer(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: CreateClassOfferDto,
  ) {
    return this.offers.offer(req.user.id, orgId, body);
  }

  @Post(':offerId/withdraw')
  withdraw(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.offers.withdrawByTutor(req.user.id, orgId, offerId);
  }
}

/** ADR-032 §7: a family answers a tutor's class offer. */
@Controller('booking/:orgId/families/:familyId/class-offers')
@UseGuards(AuthGuard)
export class FamilyClassOffersController {
  constructor(private readonly offers: ClassOffersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.offers.familyList(req.user.id, orgId, familyId);
  }

  @Post(':offerId/choose')
  choose(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body() body: ChooseClassOfferChildDto,
  ) {
    return this.offers.chooseChild(req.user.id, orgId, familyId, offerId, body);
  }

  @Post(':offerId/decline')
  decline(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body() body: DeclineClassOfferDto,
  ) {
    return this.offers.decline(req.user.id, orgId, familyId, offerId, body);
  }
}

/** ADR-032 §7: billing staff review offers when the academy asks them to. */
@Controller('booking/:orgId/admin/class-offers')
@UseGuards(AuthGuard)
export class StaffClassOffersController {
  constructor(private readonly offers: ClassOffersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.offers.staffList(req.user.id, orgId);
  }

  @Post(':offerId/approve')
  approve(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.offers.approve(req.user.id, orgId, offerId);
  }

  @Post(':offerId/decline')
  decline(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body() body: DeclineClassOfferDto,
  ) {
    return this.offers.staffDecline(req.user.id, orgId, offerId, body);
  }
}
