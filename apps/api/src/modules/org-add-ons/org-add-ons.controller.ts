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
import { IsBoolean, IsObject, IsOptional } from 'class-validator';
import type { SetOrgAddOnPayload } from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { OrgAddOnsService } from './org-add-ons.service';

class SetOrgAddOnDto implements SetOrgAddOnPayload {
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsObject() options?: Record<string, boolean>;
}

/** ADR-040 §8: Settings → Add-ons. Any member reads; only an owner switches. */
@Controller('org-add-ons/:orgId')
@UseGuards(AuthGuard)
export class OrgAddOnsController {
  constructor(private readonly addOns: OrgAddOnsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.addOns.list(req.user.id, orgId);
  }

  @Put(':addOn')
  set(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('addOn') addOn: string,
    @Body() body: SetOrgAddOnDto,
  ) {
    return this.addOns.set(req.user.id, orgId, addOn, body);
  }
}
