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
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';
import { DefaultFamilyLeadService } from './default-family-lead.service';
import { FamilyContactsService } from './family-contacts.service';
import { StaffAssignmentsService } from './staff-assignments.service';
import { StaffCoverService } from './staff-cover.service';
import { StaffWorkService } from './staff-work.service';

/** Who looks after each family and classroom (ADR-029). */
@Controller('staff-assignments')
// ADR-040 §8: 404 while the organization has Dedicated staff & teams off.
@UseGuards(AuthGuard, AddOnGuard)
@RequiresAddOn('dedicated_staff')
export class StaffAssignmentsController {
  constructor(
    private readonly assignments: StaffAssignmentsService,
    private readonly work: StaffWorkService,
    private readonly cover: StaffCoverService,
    private readonly contacts: FamilyContactsService,
    private readonly defaultLead: DefaultFamilyLeadService,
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

  /** For a parent: who looks after their family and their children's classrooms. */
  @Get('my-contacts')
  @Header('Cache-Control', 'no-store')
  myContacts(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.contacts.mine(req.user.id, orgId);
  }

  /** For a parent: a question for their family's staff, through support. */
  @Post('my-contacts/ask')
  @HttpCode(201)
  ask(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.contacts.ask(
      req.user.id,
      extractBearerToken(req.headers.authorization),
      body,
    );
  }

  @Put('contact-rule')
  setContactRule(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.contacts.setRule(req.user.id, body);
  }

  /** Who leads families created from now on. */
  @Get('default-lead')
  @Header('Cache-Control', 'no-store')
  getDefaultLead(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.defaultLead.get(req.user.id, orgId);
  }

  @Put('default-lead')
  setDefaultLead(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.defaultLead.set(req.user.id, body);
  }

  @Post('away')
  @HttpCode(200)
  addAway(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.cover.addAway(req.user.id, body);
  }

  @Delete('away/:id')
  removeAway(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('orgId') orgId: string,
  ) {
    return this.cover.removeAway(req.user.id, orgId, id);
  }

  @Get('handover')
  @Header('Cache-Control', 'no-store')
  handover(
    @Req() req: AuthenticatedRequest,
    @Query() query: { orgId?: unknown; accountId?: unknown },
  ) {
    return this.cover.handover(req.user.id, query);
  }

  @Post('handover')
  @HttpCode(200)
  handOver(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.cover.handOver(req.user.id, body);
  }

  @Put()
  save(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.assignments.save(req.user.id, body);
  }
}
