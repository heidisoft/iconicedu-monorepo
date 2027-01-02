import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IntersectionType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  CHECKOUT_UIS,
  type CheckoutUi,
  type FamilyPaymentSelection,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { CheckoutCardDto } from './checkout-card.dto';
import { BillingDocumentsService } from './billing-documents.service';
import { FamilyBillingService } from './family-billing.service';

/** Pay all due, or chosen items; owed lessons are always included (REQ-026). */
class SelectionDto {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsOptional() @IsBoolean() payAll?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  itemIds?: string[];
}

class StartPaymentDto extends IntersectionType(SelectionDto, CheckoutCardDto) {
  @Matches(/^[0-9a-f]{64}$/) quoteVersion!: string;
  @IsString() @MaxLength(300) returnPath!: string;
  /** The form on our own page, or Stripe's hosted page (default) (ADR-030). */
  @IsOptional() @IsIn(CHECKOUT_UIS) ui?: CheckoutUi;
}

class ExternalPaymentDto extends SelectionDto {
  @Matches(/^[0-9a-f]{64}$/) quoteVersion!: string;
  @IsInt() @Min(1) amountMinor!: number;
  @IsString() @MinLength(2) @MaxLength(200) externalReference!: string;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

class CardSetupDto extends CheckoutCardDto {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsString() @MaxLength(300) returnPath!: string;
  /** The form on our own page, or Stripe's hosted page (default) (ADR-030). */
  @IsOptional() @IsIn(CHECKOUT_UIS) ui?: CheckoutUi;
}

class AutopayDto {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsString() @MaxLength(1000) consentText?: string;
}

class AddCreditDto extends CheckoutCardDto {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsInt() @Min(1) @Max(100_000_000) amountMinor!: number;
  @IsString() @MaxLength(300) returnPath!: string;
  /** The form on our own page, or Stripe's hosted page (default) (ADR-030). */
  @IsOptional() @IsIn(CHECKOUT_UIS) ui?: CheckoutUi;
}

class AutoReloadDto {
  @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) thresholdMinor?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) reloadMinor?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) weeklyCapMinor?: number;
  @IsOptional() @IsString() @MaxLength(1000) consentText?: string;
  /** Accepted while booking, so the first reload waits as it does after a payment. */
  @IsOptional() @IsBoolean() atCheckout?: boolean;
}

class ReconcilePaymentDto {
  @IsString() @MinLength(3) @MaxLength(1000) note!: string;
}

class DocumentsQuery {
  @IsOptional() @IsIn(['draft', 'issued', 'paid', 'void']) status?: string;
  @IsOptional() @IsUUID() familyId?: string;
}

class IssueDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) documentIds!: string[];
}

class VoidDto {
  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}

function selectionOf(body: SelectionDto): FamilyPaymentSelection {
  return body.payAll ? { payAll: true } : { itemIds: body.itemIds ?? [] };
}

/** What a family owes, its documents and payments, and its saved card (TASK-011, TASK-013). */
@Controller('billing/:orgId/families/:familyId/billing')
@UseGuards(AuthGuard)
export class FamilyBillingController {
  constructor(private readonly billing: FamilyBillingService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  summary(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.billing.summary(req.user.id, orgId, familyId);
  }

  @Get('documents/:documentId')
  @Header('Cache-Control', 'no-store')
  document(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return this.billing.document(req.user.id, orgId, familyId, documentId);
  }

  @Post('quote')
  quote(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: SelectionDto,
  ) {
    return this.billing.quote(req.user.id, orgId, familyId, {
      currency: body.currency,
      selection: selectionOf(body),
    });
  }

  @Post('payments')
  pay(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: StartPaymentDto,
  ) {
    return this.billing.startPayment(req.user.id, orgId, familyId, {
      currency: body.currency,
      selection: selectionOf(body),
      quoteVersion: body.quoteVersion,
      returnPath: body.returnPath,
      ui: body.ui,
      saveCard: body.saveCard,
      autopayConsentText: body.autopayConsentText,
      autoReload: body.autoReload,
      payerEmail: req.user.email,
    });
  }

  @Post('card')
  saveCard(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: CardSetupDto,
  ) {
    return this.billing.startCardSetup(req.user.id, orgId, familyId, {
      ...body,
      payerEmail: req.user.email,
    });
  }

  @Put('autopay')
  autopay(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: AutopayDto,
  ) {
    return this.billing.setAutopay(req.user.id, orgId, familyId, body);
  }

  /** Add credit now, through Stripe Checkout. */
  @Post('credit')
  addCredit(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: AddCreditDto,
  ) {
    return this.billing.addCredit(req.user.id, orgId, familyId, {
      ...body,
      payerEmail: req.user.email,
    });
  }

  /** Auto-reload: threshold, reload amount and weekly maximum, with consent. */
  @Put('auto-reload')
  autoReload(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: AutoReloadDto,
  ) {
    return this.billing.setAutoReload(req.user.id, orgId, familyId, body);
  }

  @Delete('card/:methodId')
  removeCard(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Param('methodId', ParseUUIDPipe) methodId: string,
  ) {
    return this.billing.removeCard(req.user.id, orgId, familyId, methodId);
  }
}

/** The families the signed-in guardian can see billing for (REQ-011). */
@Controller('billing/:orgId/my-families')
@UseGuards(AuthGuard)
export class MyBillingFamiliesController {
  constructor(private readonly billing: FamilyBillingService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.billing.myFamilies(req.user.id, orgId);
  }
}

const CHECKOUT_SESSION_ID = /^cs_[A-Za-z0-9_]{1,250}$/;

/**
 * Where a payment or card setup started on our own page stands (ADR-030), for
 * the page that waits on it. Only the family that started it may read it.
 */
@Controller('billing/:orgId/checkouts')
@UseGuards(AuthGuard)
export class CheckoutStateController {
  constructor(private readonly billing: FamilyBillingService) {}

  @Get(':sessionId')
  @Header('Cache-Control', 'no-store')
  state(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('sessionId') sessionId: string,
  ) {
    if (!CHECKOUT_SESSION_ID.test(sessionId))
      throw new NotFoundException('Checkout not found');
    return this.billing.checkoutState(req.user.id, orgId, sessionId);
  }
}

/** Staff: top-ups, bills and credit notes, month-end review, and payments received elsewhere. */
@Controller('billing/:orgId/documents')
@UseGuards(AuthGuard)
export class StaffBillingDocumentsController {
  constructor(
    private readonly documents: BillingDocumentsService,
    private readonly billing: FamilyBillingService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: DocumentsQuery,
  ) {
    return this.documents.list(req.user.id, orgId, query);
  }

  @Get('families/:familyId')
  @Header('Cache-Control', 'no-store')
  family(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
  ) {
    return this.billing.summaryForStaff(req.user.id, orgId, familyId);
  }

  @Post('families/:familyId/quote')
  quote(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: SelectionDto,
  ) {
    return this.billing.quoteForStaff(req.user.id, orgId, familyId, {
      currency: body.currency,
      selection: selectionOf(body),
    });
  }

  @Post('families/:familyId/payments')
  recordPayment(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('familyId', ParseUUIDPipe) familyId: string,
    @Body() body: ExternalPaymentDto,
  ) {
    return this.billing.recordExternalPayment(req.user.id, orgId, familyId, {
      currency: body.currency,
      selection: selectionOf(body),
      quoteVersion: body.quoteVersion,
      amountMinor: body.amountMinor,
      externalReference: body.externalReference,
      reason: body.reason,
    });
  }

  @Post('run')
  run(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.documents.runNow(req.user.id, orgId);
  }

  /** TASK-036: drafted bills awaiting month-end review, with their flags. */
  @Get('review')
  @Header('Cache-Control', 'no-store')
  review(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.documents.reviewList(req.user.id, orgId);
  }

  /** TASK-036: approve every unflagged draft at once. */
  @Post('review/approve-unflagged')
  approveUnflagged(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.documents.approveUnflagged(req.user.id, orgId);
  }

  @Post('issue')
  issue(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: IssueDto,
  ) {
    return this.documents.issueDrafts(req.user.id, orgId, body.documentIds);
  }

  @Get(':documentId')
  @Header('Cache-Control', 'no-store')
  detail(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return this.documents.detail(req.user.id, orgId, documentId);
  }

  @Post(':documentId/void')
  void(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() body: VoidDto,
  ) {
    return this.documents.voidDocument(req.user.id, orgId, documentId, body.reason);
  }
}

/** Staff: family payments to reconcile (TASK-024, REQ-026). */
@Controller('billing/:orgId/family-payments')
@UseGuards(AuthGuard)
export class StaffFamilyPaymentsController {
  constructor(private readonly billing: FamilyBillingService) {}

  @Get('exceptions')
  @Header('Cache-Control', 'no-store')
  exceptions(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.billing.paymentExceptions(req.user.id, orgId);
  }

  @Post(':paymentId/settle')
  settle(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.billing.retrySettlement(req.user.id, orgId, paymentId);
  }

  @Post(':paymentId/reconcile')
  reconcile(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() body: ReconcilePaymentDto,
  ) {
    return this.billing.reconcilePayment(req.user.id, orgId, paymentId, body);
  }
}
