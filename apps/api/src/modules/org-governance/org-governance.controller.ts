import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { OrgMemberPolicySection } from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import {
  MEMBER_POLICY_SECTION_PERMISSIONS,
  OrgGovernanceService,
} from './org-governance.service';

function policySection(value: string): OrgMemberPolicySection {
  if (!Object.prototype.hasOwnProperty.call(MEMBER_POLICY_SECTION_PERMISSIONS, value)) {
    throw new BadRequestException('Unknown rules section');
  }
  return value as OrgMemberPolicySection;
}

/**
 * Member rules (who may sign up, whom students may message): reading needs either
 * section's permission, changing a section needs its own (settings.signup,
 * settings.messaging). Values are normalized, so unknown keys are dropped.
 */
@Controller('org-member-policies/:orgId')
@UseGuards(AuthGuard)
export class OrgMemberPoliciesController {
  constructor(private readonly governance: OrgGovernanceService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.governance.getPolicies(req.user.id, orgId);
  }

  @Put(':section')
  update(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('section') section: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.governance.updateSection(
      req.user.id,
      orgId,
      policySection(section),
      body,
    );
  }
}

/** The organization audit log (`audit.view`). */
@Controller('org-audit/:orgId')
@UseGuards(AuthGuard)
export class OrgAuditController {
  constructor(private readonly governance: OrgGovernanceService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query('before') before?: string,
  ) {
    return this.governance.listAuditEvents(req.user.id, orgId, before ?? null);
  }
}
