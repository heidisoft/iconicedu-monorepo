import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { ProviderReconciliationService } from './provider-reconciliation.service';

class ReconciliationQuery {
  @IsOptional() @IsIn(['open', 'all']) include?: 'open' | 'all';
}

class ResolveDifferenceDto {
  @IsString() @MinLength(3) @MaxLength(1000) note!: string;
}

/** The staff exception list from the daily provider reconciliation (TASK-028). */
@Controller('billing/:orgId/reconciliation')
@UseGuards(AuthGuard)
export class ProviderReconciliationController {
  constructor(private readonly reconciliation: ProviderReconciliationService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  overview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: ReconciliationQuery,
  ) {
    return this.reconciliation.overview(req.user.id, orgId, query.include ?? 'open');
  }

  @Post('differences/:differenceId/resolve')
  resolve(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('differenceId', ParseUUIDPipe) differenceId: string,
    @Body() body: ResolveDifferenceDto,
  ) {
    return this.reconciliation.resolve(req.user.id, orgId, differenceId, body.note);
  }
}
