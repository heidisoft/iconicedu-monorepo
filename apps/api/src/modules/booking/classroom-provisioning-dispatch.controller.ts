import {
  Body,
  Controller,
  Headers,
  Optional,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { parseDispatchRemindersDto } from '@iconicedu/api/modules/reminders/dto/dispatch-reminders.dto';
import { BillingDocumentsService } from '@iconicedu/api/modules/billing/billing-documents.service';
import { CreditRefundsService } from '@iconicedu/api/modules/billing/credit-refunds.service';
import { FamilyBillingService } from '@iconicedu/api/modules/billing/family-billing.service';
import { LessonChargesService } from '@iconicedu/api/modules/billing/lesson-charges.service';
import { ProviderReconciliationService } from '@iconicedu/api/modules/billing/provider-reconciliation.service';
import { BookingCheckoutService } from './booking-checkout.service';
import { ClassroomMemberSyncService } from './classroom-member-sync.service';
import { ClassroomProvisioningService } from './classroom-provisioning.service';
import { LessonProposalsService } from './lesson-proposals.service';

/**
 * Internal worker endpoint called by the `classroom-provisioning-dispatch` Edge
 * Function every minute. Authorized with the shared events dispatch token, like
 * the other dispatch workers. Each run provisions due classrooms, then syncs
 * the members of classrooms whose family changed, then settles paid checkouts
 * the webhook could not settle, then posts lesson outcomes to billing (TASK-005),
 * then sends and tracks credit refunds (TASK-012), then issues monthly top-ups
 * and bills (TASK-009) and settles, expires and autopays family payments
 * (TASK-011, TASK-013), then books extra lessons whose proposal was paid for
 * (ADR-032), then reconciles yesterday's Stripe activity once a
 * day per organization (TASK-028).
 */
@Controller()
export class ClassroomProvisioningDispatchController {
  constructor(
    private readonly classrooms: ClassroomProvisioningService,
    private readonly members: ClassroomMemberSyncService,
    @Optional() private readonly checkouts?: BookingCheckoutService,
    @Optional() private readonly lessonCharges?: LessonChargesService,
    @Optional() private readonly refunds?: CreditRefundsService,
    @Optional() private readonly documents?: BillingDocumentsService,
    @Optional() private readonly familyBilling?: FamilyBillingService,
    @Optional() private readonly reconciliation?: ProviderReconciliationService,
    @Optional() private readonly lessonProposals?: LessonProposalsService,
  ) {}

  @Post('internal/classroom-provisioning/dispatch')
  async dispatch(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown,
  ) {
    const token = process.env.INTERNAL_EVENTS_TOKEN?.trim() || '';
    if (!token || authorization !== `Bearer ${token}`) {
      throw new UnauthorizedException('Unauthorized');
    }
    const dto = parseDispatchRemindersDto(body);
    const leaseOwner = dto.leaseOwner ?? 'classroom-provisioning-dispatch-api';
    const provisioning = await this.classrooms.dispatchDue({ ...dto, leaseOwner });
    const memberSync = await this.members.dispatchDue({ ...dto, leaseOwner });
    // Paid checkouts whose webhook settlement failed; settling may queue classrooms.
    const checkoutSettlement = await this.checkouts?.settleDue();
    // After settlement, so a lesson's credit is reserved before its outcome posts.
    const lessonOutcomes = await this.lessonCharges?.sweep();
    // Automatic refunds of unused lapsed payments, retries and refund status polling.
    const refunds = await this.refunds?.sweep();
    // After outcomes post, so a bill includes the lessons charged this run.
    const billingDocuments = await this.documents?.runDueThrottled();
    const familyPayments = await this.familyBilling?.sweep();
    // Paid proposals the payment event didn't book; after settlement adds the credit.
    const lessonProposals = await this.lessonProposals?.sweepPaid();
    // Last: compares the finished previous day; a no-op once each org has run.
    const reconciliation = await this.reconciliation?.runDue();
    return {
      ...provisioning,
      memberSync,
      checkoutSettlement,
      lessonOutcomes,
      refunds,
      billingDocuments,
      familyPayments,
      lessonProposals,
      reconciliation,
    };
  }
}
