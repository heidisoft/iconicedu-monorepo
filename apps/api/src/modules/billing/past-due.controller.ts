import {
  Body,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import {
  PAST_DUE_DECISIONS,
  type PastDueDecision,
  type RecordPastDueDecisionPayload,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  assertTutoringBookingEnabled,
  requireGuardianForFamily,
} from '@iconicedu/api/modules/booking/booking-access';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { readFamilyStatement } from './family-statement';
import { PastDueService } from './past-due.service';

class DecisionDto implements RecordPastDueDecisionPayload {
  @IsIn(PAST_DUE_DECISIONS) decision!: PastDueDecision;
  @IsString() @Length(3, 1000) reason!: string;
  @IsOptional() @IsString() @Length(8, 200) @Matches(/^[\w:.-]+$/) operationKey?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) effectiveFrom?: string;
}

class StatementQuery {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @Matches(/^\d{4}-\d{2}$/) month!: string;
}

/** TASK-017 and TASK-023: staff past-due decisions and pay-after approvals. */
@Controller('billing/:orgId/past-due')
@UseGuards(AuthGuard)
export class PastDueController {
  constructor(private readonly pastDue: PastDueService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  overview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.pastDue.overview(req.user.id, orgId);
  }

  @Post('enrollments/:enrollmentId/decision')
  decide(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
    @Body() body: DecisionDto,
  ) {
    return this.pastDue.decide(req.user.id, orgId, enrollmentId, body);
  }
}

/** TASK-023 (REQ-011): the family statement for a closed month. */
@Controller('billing/:orgId/families/:familyId/statement')
@UseGuards(AuthGuard)
export class FamilyStatementController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async statement(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Query() query: StatementQuery,
  ) {
    await assertTutoringBookingEnabled(orgId);
    await requireGuardianForFamily(this.prisma, {
      authUserId: req.user.id,
      orgId,
      familyId,
    });
    const account = await this.prisma.familyBillingAccount.findFirst({
      where: { orgId, familyId, currency: query.currency.toUpperCase() },
      select: { id: true, orgId: true, familyId: true, currency: true },
    });
    if (!account) throw new NotFoundException('No billing in this currency');
    return readFamilyStatement(this.prisma, account, `${query.month}-01`);
  }
}
