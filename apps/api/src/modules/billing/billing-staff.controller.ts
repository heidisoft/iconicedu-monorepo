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
import { IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { BillingStaffService } from './billing-staff.service';

class BillingStaffChangeDto {
  @IsBoolean()
  granted!: boolean;

  /** Optional: the Roles & permissions switch sends none. */
  @IsOptional()
  @IsString()
  @Length(1, 500)
  @Matches(/\S/)
  reason?: string;
}

@Controller('billing/:orgId/staff')
@UseGuards(AuthGuard)
export class BillingStaffController {
  constructor(private readonly staff: BillingStaffService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.staff.list(req.user.id, orgId);
  }

  @Put(':accountId')
  change(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() body: BillingStaffChangeDto,
  ) {
    return this.staff.change(req.user.id, orgId, accountId, body);
  }
}
