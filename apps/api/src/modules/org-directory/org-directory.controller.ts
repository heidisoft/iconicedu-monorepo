import { Controller, Get, Header, Param } from '@nestjs/common';
import { OrgDirectoryService } from './org-directory.service';

/**
 * Public: a workspace's id, name and address, for the pages people see before
 * they sign in (ADR-038 phase 4d). The sign-in page already shows these to anyone
 * who knows the address.
 */
@Controller('org-directory')
export class OrgDirectoryController {
  constructor(private readonly directory: OrgDirectoryService) {}

  @Get('default')
  @Header('Cache-Control', 'no-store')
  defaultOrg() {
    return this.directory.defaultOrg();
  }

  @Get('slug/:slug')
  @Header('Cache-Control', 'no-store')
  bySlug(@Param('slug') slug: string) {
    return this.directory.bySlug(slug);
  }

  @Get('id/:id')
  @Header('Cache-Control', 'no-store')
  byId(@Param('id') id: string) {
    return this.directory.byId(id);
  }
}
