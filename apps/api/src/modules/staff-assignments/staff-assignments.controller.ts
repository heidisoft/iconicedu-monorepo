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
import { StaffWorkService } from './staff-work.service';

/** Who looks after each family and classroom (ADR-029). */
@Controller('staff-assignments')
@UseGuards(AuthGuard)
export class StaffAssignmentsController {
  constructor(
    private readonly assignments: StaffAssignmentsService,
    private readonly work: StaffWorkService,
  ) {}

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

  @Get('summary')
  @Header('Cache-Control', 'no-store')
  summary(
    @Req() req: AuthenticatedRequest,
    @Query() query: { orgId?: unknown; kind?: unknown },
  ) {
    return this.work.summary(req.user.id, query);
  }

  @Get('mine')
  @Header('Cache-Control', 'no-store')
  mine(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.work.mine(req.user.id, orgId);
  }

  @Get('person')
  @Header('Cache-Control', 'no-store')
  person(
    @Req() req: AuthenticatedRequest,
    @Query() query: { orgId?: unknown; accountId?: unknown },
  ) {
    return this.work.person(req.user.id, query);
  }

  @Put()
  save(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.assignments.save(req.user.id, body);
  }
}
