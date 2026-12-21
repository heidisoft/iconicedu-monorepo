import {
  Body,
  Controller,
  Get,
  Header,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { StaffAssignmentsService } from './staff-assignments.service';

/** Who looks after each family and classroom (ADR-029). */
@Controller('staff-assignments')
@UseGuards(AuthGuard)
export class StaffAssignmentsController {
  constructor(private readonly assignments: StaffAssignmentsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Query() query: { orgId?: unknown; familyId?: unknown; learningSpaceId?: unknown },
  ) {
    return this.assignments.list(req.user.id, query);
  }

  @Get('candidates')
  @Header('Cache-Control', 'no-store')
  candidates(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.assignments.candidates(req.user.id, orgId);
  }

  @Put()
  save(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.assignments.save(req.user.id, body);
  }
}
