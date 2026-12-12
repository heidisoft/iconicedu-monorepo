import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsNumber, IsPositive, Max } from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { FxRatesService } from './fx-rates.service';

class SetManualRateDto {
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @IsPositive()
  @Max(9_999_999_999)
  rate!: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Indicative exchange rates for display estimates. Signed-in users only, so the
 * shared feed quota is not open to the internet. `rates` is null while no fresh
 * rates are available; the app then shows no estimates.
 */
@Controller('fx')
@UseGuards(AuthGuard)
export class FxController {
  constructor(private readonly fx: FxRatesService) {}

  /** With `orgId` (a member's own org), its manual rates fill in for the feed. */
  @Get('rates/:base')
  async rates(
    @Req() req: AuthenticatedRequest,
    @Param('base') base: string,
    @Query('orgId') orgId?: string,
  ) {
    const org = orgId && UUID.test(orgId) ? orgId : undefined;
    if (org) await loadOrgAccess(req.user.id, org);
    return { rates: await this.fx.ratesFor(base, new Date(), org) };
  }

  @Get('orgs/:orgId/manual-rates')
  @Header('Cache-Control', 'no-store')
  async listManual(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    await requireBillingStaff(req.user.id, orgId, 'billing.view');
    return this.fx.listManual(orgId);
  }

  @Put('orgs/:orgId/manual-rates/:quote')
  @Header('Cache-Control', 'no-store')
  async setManual(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('quote') quote: string,
    @Body() body: SetManualRateDto,
  ) {
    const accountId = await requireBillingStaff(req.user.id, orgId, 'billing.settings');
    return this.fx.setManual(orgId, accountId, quote, body.rate);
  }

  @Delete('orgs/:orgId/manual-rates/:quote')
  @Header('Cache-Control', 'no-store')
  async deleteManual(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('quote') quote: string,
  ) {
    await requireBillingStaff(req.user.id, orgId, 'billing.settings');
    return this.fx.deleteManual(orgId, quote);
  }
}
