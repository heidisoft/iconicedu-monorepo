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
import { AddOnGuard, RequiresAddOn } from '@iconicedu/api/lib/org/add-ons';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { StaffTeamsService } from './staff-teams.service';

/** Named groups of staff that look after classrooms, families and tutors (ADR-036). */
@Controller('staff-teams')
// ADR-040 §8: 404 while the organization has Dedicated staff & teams off.
@UseGuards(AuthGuard, AddOnGuard)
@RequiresAddOn('dedicated_staff')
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

  /** Which team each support category goes to (ADR-036 §9). Before `:teamId`. */
  @Put('routing')
  saveRouting(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.teams.saveRouting(req.user.id, body);
  }

  /** The team every new family joins (ADR-036 §11). Before `:teamId`. */
  @Put('new-families')
  saveNewFamilyTeam(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.teams.saveNewFamilyTeam(req.user.id, body);
  }

  /** The team every new tutor joins (ADR-036 §13). Before `:teamId`. */
  @Put('new-tutors')
  saveNewTutorTeam(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.teams.saveNewTutorTeam(req.user.id, body);
  }

  /** A family's home teams, from its Staff dialog (ADR-036 §13). */
  @Put('families/:familyId')
  saveFamilyTeams(
    @Req() req: AuthenticatedRequest,
    @Param('familyId') familyId: string,
    @Body() body: unknown,
  ) {
    return this.teams.saveFamilyTeams(req.user.id, familyId, body);
  }

  /** A tutor's home teams (ADR-036 §13). */
  @Get('tutors/:tutorProfileId')
  @Header('Cache-Control', 'no-store')
  tutorTeams(
    @Req() req: AuthenticatedRequest,
    @Param('tutorProfileId') tutorProfileId: string,
    @Query('orgId') orgId: string,
  ) {
    return this.teams.tutorTeams(req.user.id, tutorProfileId, orgId);
  }

  @Put('tutors/:tutorProfileId')
  saveTutorTeams(
    @Req() req: AuthenticatedRequest,
    @Param('tutorProfileId') tutorProfileId: string,
    @Body() body: unknown,
  ) {
    return this.teams.saveTutorTeams(req.user.id, tutorProfileId, body);
  }

  /** The teams that look after one classroom, from its Dedicated staff tab (ADR-036 §2). */
  @Put('classrooms/:learningSpaceId')
  saveClassroomTeams(
    @Req() req: AuthenticatedRequest,
    @Param('learningSpaceId') learningSpaceId: string,
    @Body() body: unknown,
  ) {
    return this.teams.saveClassroomTeams(req.user.id, learningSpaceId, body);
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
