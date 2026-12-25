import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { StaffTeamsService } from './staff-teams.service';

/** Named groups of staff that look after classrooms (ADR-036). */
@Controller('staff-teams')
@UseGuards(AuthGuard)
export class StaffTeamsController {
  constructor(private readonly teams: StaffTeamsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.teams.list(req.user.id, orgId);
  }

  @Post()
  @HttpCode(201)
  create(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.teams.create(req.user.id, body);
  }

  @Put(':teamId')
  update(
    @Req() req: AuthenticatedRequest,
    @Param('teamId') teamId: string,
    @Body() body: unknown,
  ) {
    return this.teams.update(req.user.id, teamId, body);
  }

  /** Archives the team: its classrooms lose its members as their team. */
  @Delete(':teamId')
  archive(
    @Req() req: AuthenticatedRequest,
    @Param('teamId') teamId: string,
    @Query('orgId') orgId: string,
  ) {
    return this.teams.archive(req.user.id, teamId, orgId);
  }
}
