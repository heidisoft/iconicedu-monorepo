import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import type {
  PublishFamilyCurrencyPayload,
  SetFamilyBillingCurrencyPayload,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { FamilyCurrenciesService } from './family-currencies.service';

class PublishFamilyCurrencyDto implements PublishFamilyCurrencyPayload {
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsBoolean() enabled!: boolean;
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  roundingStepMinor!: number | null;
  @IsString() @Length(1, 1000) @Matches(/\S/) reason!: string;
}

class SetFamilyCurrencyDto implements SetFamilyBillingCurrencyPayload {
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsOptional() @IsString() @Length(1, 1000) @Matches(/\S/) reason?: string;
}

/** ADR-035 phase 3: the currencies families may pay in (staff, under Payments). */
@Controller('billing/:orgId/pricing/family-currencies')
@UseGuards(AuthGuard)
export class FamilyCurrencySettingsController {
  constructor(private readonly currencies: FamilyCurrenciesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  overview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.currencies.overview(req.user.id, orgId);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  publish(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishFamilyCurrencyDto,
  ) {
    return this.currencies.publish(req.user.id, orgId, body);
  }
}

/** ADR-035 phase 3: a family's billing currency, for its guardian. */
@Controller('billing/:orgId/families/:familyId/currency')
@UseGuards(AuthGuard)
export class FamilyCurrencyController {
  constructor(private readonly currencies: FamilyCurrenciesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.currencies.forGuardian(req.user.id, orgId, familyId);
  }

  @Put()
  set(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: SetFamilyCurrencyDto,
  ) {
    return this.currencies.setByGuardian(req.user.id, orgId, familyId, body);
  }
}

/** ADR-035 phase 3: staff read or change a family's billing currency, with a reason. */
@Controller('billing/:orgId/staff/families/:familyId/currency')
@UseGuards(AuthGuard)
export class StaffFamilyCurrencyController {
  constructor(private readonly currencies: FamilyCurrenciesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.currencies.forStaff(req.user.id, orgId, familyId);
  }

  @Put()
  set(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: SetFamilyCurrencyDto,
  ) {
    return this.currencies.setByStaff(req.user.id, orgId, familyId, body);
  }
}
