import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { SetFamilyCurrencyDto } from '@iconicedu/api/modules/billing/family-currencies.controller';
import { FamilyCurrenciesService } from '@iconicedu/api/modules/billing/family-currencies.service';
import { EnrollmentChangesService } from './enrollment-changes.service';

/**
 * ADR-035 phase 3: staff read or change a family's billing currency, with a
 * reason. It lives with booking because a change also moves the family's
 * booked classes to the new currency (phase 3a-2).
 */
@Controller('billing/:orgId/staff/families/:familyId/currency')
@UseGuards(AuthGuard)
export class StaffFamilyCurrencyController {
  constructor(
    private readonly currencies: FamilyCurrenciesService,
    private readonly enrollmentChanges: EnrollmentChangesService,
  ) {}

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
    return this.currencies.setByStaff(req.user.id, orgId, familyId, body, (tx, move) =>
      this.enrollmentChanges.moveFamilyToCurrency(tx, move),
    );
  }
}
