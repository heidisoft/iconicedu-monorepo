import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type {
  CreateOrgSubjectCatalogItemInput,
  UpdateOrgSubjectCatalogItemInput,
} from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { SubjectCatalogService } from '@iconicedu/api/modules/subject-catalog/subject-catalog.service';
import {
  extractBearerToken,
  type AuthenticatedRequest,
} from '@iconicedu/api/lib/http/authenticated-request';

@Controller()
@UseGuards(AuthGuard)
export class SubjectCatalogController {
  constructor(private readonly catalog: SubjectCatalogService) {}

  /** The subjects a member can choose from (ADR-038 phase 2). */
  @Get('subject-catalog/options')
  options(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.catalog.options(extractBearerToken(req.headers.authorization), orgId);
  }

  @Get('admin/settings/subjects')
  snapshot(@Req() req: AuthenticatedRequest, @Query('orgId') orgId: string) {
    return this.catalog.snapshot(req.user.id, orgId);
  }

  @Post('admin/settings/subjects')
  create(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateOrgSubjectCatalogItemInput,
  ) {
    return this.catalog.create(req.user.id, body);
  }

  @Patch('admin/settings/subjects')
  update(
    @Req() req: AuthenticatedRequest,
    @Body() body: UpdateOrgSubjectCatalogItemInput,
  ) {
    return this.catalog.update(req.user.id, body);
  }
}
