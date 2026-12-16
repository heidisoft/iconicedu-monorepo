import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { ClassroomDefaultsService } from './classroom-defaults.service';

/**
 * How a new classroom starts (Admin → Settings → Classrooms). Reading needs
 * `settings.general` or `classrooms.view`; changing needs `settings.general`.
 * The body is normalized, so unknown values fall back to the platform defaults.
 */
@Controller('classroom-defaults/:orgId')
@UseGuards(AuthGuard)
export class ClassroomDefaultsController {
  constructor(private readonly defaults: ClassroomDefaultsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.defaults.get(req.user.id, orgId);
  }

  @Put()
  update(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.defaults.update(req.user.id, orgId, body);
  }
}
