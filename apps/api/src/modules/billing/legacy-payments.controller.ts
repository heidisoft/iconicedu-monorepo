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
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type {
  LegacyPaymentAllocation,
  RecordLegacyPaymentPayload,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { LegacyPaymentsService } from './legacy-payments.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

class LookupDto {
  @IsOptional() @IsString() @MaxLength(255) sourceAccountId?: string;
  @IsString() @MinLength(3) @MaxLength(255) transactionId!: string;
}

class RecordLegacyPaymentDto implements RecordLegacyPaymentPayload {
  @IsUUID() familyId!: string;
  @IsOptional() @IsUUID() classroomId?: string;
  @IsOptional() @IsString() @MaxLength(255) sourceAccountId?: string;
  @IsString() @MinLength(3) @MaxLength(255) transactionId!: string;
  @IsOptional() @IsString() @MaxLength(500) paymentLinkReference?: string;
  @IsOptional() @IsInt() @Min(1) amountMinor?: number;
  @IsOptional() @Matches(/^[A-Za-z]{3}$/) currency?: string;
  @IsOptional() @IsInt() @Min(0) refundedMinor?: number;
  @IsOptional() @Matches(DATE) paidOn?: string;
  @IsIn(['bill', 'credit', 'history']) allocation!: LegacyPaymentAllocation;
  @IsOptional() @IsUUID() billDocumentId?: string;
  @IsOptional() @IsInt() @Min(0) creditMinor?: number;
  @IsOptional() @Matches(DATE) coveredUntil?: string;
  @IsOptional() @IsString() @MaxLength(2000) evidence?: string;
  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}

class ImportDto {
  @IsString() @MinLength(1) @MaxLength(1_000_000) csv!: string;
  @IsOptional() @IsString() @MaxLength(255) fileName?: string;
  @IsBoolean() apply!: boolean;
}

class ListQuery {
  @IsOptional() @IsUUID() familyId?: string;
}

class HistoryQuery {
  @IsOptional() @Matches(/^[A-Za-z]{3}$/) currency?: string;
}

/** Staff record and import legacy Stripe Payment Link payments (TASK-042). */
@Controller('billing/:orgId/legacy-payments')
@UseGuards(AuthGuard)
export class LegacyPaymentsController {
  constructor(private readonly legacy: LegacyPaymentsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: ListQuery,
  ) {
    return this.legacy.list(req.user.id, orgId, query.familyId);
  }

  @Post('lookup')
  lookup(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: LookupDto,
  ) {
    return this.legacy.lookup(req.user.id, orgId, body);
  }

  @Post()
  record(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: RecordLegacyPaymentDto,
  ) {
    return this.legacy.record(req.user.id, orgId, body);
  }

  @Post('import')
  importCsv(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: ImportDto,
  ) {
    return this.legacy.importCsv(req.user.id, orgId, body);
  }

  @Get('families/:familyId/credit-history')
  @Header('Cache-Control', 'no-store')
  staffCreditHistory(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Query() query: HistoryQuery,
  ) {
    return this.legacy.creditHistoryForStaff(
      req.user.id,
      orgId,
      familyId,
      query.currency,
    );
  }
}

/** A family's earlier payments and which payment paid each lesson (TASK-008). */
@Controller('billing/:orgId/families/:familyId/credit-history')
@UseGuards(AuthGuard)
export class FamilyCreditHistoryController {
  constructor(private readonly legacy: LegacyPaymentsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  history(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Query() query: HistoryQuery,
  ) {
    return this.legacy.creditHistoryForFamily(
      req.user.id,
      orgId,
      familyId,
      query.currency,
    );
  }
}
