import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { StaffHomeService } from './staff-home.service';

@Controller('orgs/:orgId/staff-home')
@UseGuards(AuthGuard)
export class StaffHomeController {
  constructor(private readonly staffHome: StaffHomeService) {}

  /** The academy's size and the work waiting for the signed-in staff member. */
  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.staffHome.get(req.user.id, orgId);
  }
}
