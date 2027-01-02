import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  GradeLevel,
  type FamilyPricingMethod,
  type SavePriceTablePayload,
  type SavePriceTableRowPayload,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { PriceTableService } from './price-table.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
const given = (_: unknown, value: unknown) => value !== undefined;

class OwnPriceTableQueryDto {
  @Matches(DATE)
  asOf!: string;

  @ValidateIf(given)
  @Matches(CURRENCY)
  payCurrency?: string;
}

class PriceTableQueryDto {
  @Matches(DATE)
  asOf!: string;

  @ValidateIf(given)
  @Matches(CURRENCY)
  payCurrency?: string;

  @ValidateIf(given)
  @Matches(CURRENCY)
  familyCurrency?: string;
}

class PriceTableClassesQueryDto {
  @Matches(DATE)
  asOf!: string;
}

class FamilyPricingChoiceDto {
  @IsIn(['fixed_rate', 'plus_amount', 'plus_percent', 'none'])
  method!: FamilyPricingMethod | 'none';

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  amount!: number;
}

class PriceTableRowDto implements SavePriceTableRowPayload {
  @IsUUID()
  subjectId!: string;

  @ValidateIf((_, value) => value !== null)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsEnum(GradeLevel, { each: true })
  gradeIds!: GradeLevel[] | null;

  @ValidateIf(given)
  @IsInt()
  @Min(0)
  @Max(2_000_000_000)
  tutorPayMinor?: number;

  @ValidateIf(given)
  @IsObject()
  @ValidateNested()
  @Type(() => FamilyPricingChoiceDto)
  familyPricing?: FamilyPricingChoiceDto;
}

class SavePriceTableDto implements SavePriceTablePayload {
  @Matches(CURRENCY)
  payCurrency!: string;

  @Matches(CURRENCY)
  familyCurrency!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => PriceTableRowDto)
  rows!: PriceTableRowDto[];

  @ValidateIf(given)
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  classroomIds?: string[];

  @Matches(DATE)
  effectiveFrom!: string;

  @IsString()
  @Length(1, 500)
  @Matches(/\S/)
  reason!: string;
}

/** ADR-043 §1: prices by tutor, subject and grade, read and saved as one table. */
@Controller('billing/:orgId/pricing')
@UseGuards(AuthGuard)
export class PriceTableController {
  constructor(private readonly tables: PriceTableService) {}

  @Get('tutor-rates/self/price-table')
  @Header('Cache-Control', 'no-store')
  own(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: OwnPriceTableQueryDto,
  ) {
    return this.tables.readOwn(req.user.id, orgId, query);
  }

  @Get('tutor-rates/self/price-table/classes')
  @Header('Cache-Control', 'no-store')
  ownClasses(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: PriceTableClassesQueryDto,
  ) {
    return this.tables.listOwnClasses(req.user.id, orgId, query.asOf);
  }

  @Get('tutors/:tutorProfileId/price-table')
  @Header('Cache-Control', 'no-store')
  tutor(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Query() query: PriceTableQueryDto,
  ) {
    return this.tables.readForTutor(req.user.id, orgId, tutorProfileId, query);
  }

  @Get('tutors/:tutorProfileId/price-table/classes')
  @Header('Cache-Control', 'no-store')
  classes(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Query() query: PriceTableClassesQueryDto,
  ) {
    return this.tables.listClasses(req.user.id, orgId, tutorProfileId, query.asOf);
  }

  @Post('tutors/:tutorProfileId/price-table')
  @HttpCode(200)
  saveTutor(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Body() body: SavePriceTableDto,
  ) {
    return this.tables.saveForTutor(req.user.id, orgId, tutorProfileId, body);
  }

  @Get('subjects/:subjectId/price-table')
  @Header('Cache-Control', 'no-store')
  subject(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('subjectId', ParseUUIDPipe) subjectId: string,
    @Query() query: PriceTableQueryDto,
  ) {
    return this.tables.readForSubject(req.user.id, orgId, subjectId, query);
  }

  @Post('subjects/:subjectId/price-table')
  @HttpCode(200)
  saveSubject(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('subjectId', ParseUUIDPipe) subjectId: string,
    @Body() body: SavePriceTableDto,
  ) {
    return this.tables.saveForSubject(req.user.id, orgId, subjectId, body);
  }
}
