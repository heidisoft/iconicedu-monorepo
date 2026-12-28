import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { SupportModule } from '@iconicedu/api/modules/support/support.module';
import { FxModule } from '@iconicedu/api/modules/fx/fx.module';
import { PaymentProvidersModule } from '@iconicedu/api/modules/payments/payment-providers.module';
import {
  FamilyRefundsController,
  StaffRefundsController,
} from './credit-refunds.controller';
import { CreditRefundsService } from './credit-refunds.service';
import { BillingAdjustmentsController } from './billing-adjustments.controller';
import { BillingLookupsController } from './billing-lookups.controller';
import { BillingLookupsService } from './billing-lookups.service';
import { BillingAdjustmentsService } from './billing-adjustments.service';
import { AutomaticOffersService } from './automatic-offers.service';
import { StripeTaxRateService } from './stripe-tax-rate.service';
import { BillingAuditController } from './billing-audit.controller';
import { BillingPricingController } from './billing-pricing.controller';
import { PriceTableController } from './price-table.controller';
import { PriceTableService } from './price-table.service';
import { BillingPricingService } from './billing-pricing.service';
import { BillingSettingsController } from './billing-settings.controller';
import { BillingSettingsService } from './billing-settings.service';
import { BillingStaffAreaController } from './billing-staff-area.controller';
import { BillingStaffAreaService } from './billing-staff-area.service';
import { LessonBillingOutcomeController } from './lesson-billing-outcome.controller';
import { LessonChargesService } from './lesson-charges.service';
import { BillingDocumentsService } from './billing-documents.service';
import {
  FamilyBillingController,
  MyBillingFamiliesController,
  CheckoutStateController,
  StaffBillingDocumentsController,
  StaffFamilyPaymentsController,
} from './family-billing.controller';
import { FamilyBillingService } from './family-billing.service';
import {
  FamilyCreditHistoryController,
  LegacyPaymentsController,
} from './legacy-payments.controller';
import { LegacyPaymentsService } from './legacy-payments.service';
import { JoinCoverageController } from './join-coverage.controller';
import { JoinCoverageService } from './join-coverage.service';
import { PaymentOptionSwitchController } from './payment-option-switch.controller';
import { PaymentOptionSwitchService } from './payment-option-switch.service';
import { FamilyStatementController, PastDueController } from './past-due.controller';
import { PastDueService } from './past-due.service';
import { ProviderReconciliationController } from './provider-reconciliation.controller';
import { ProviderReconciliationService } from './provider-reconciliation.service';

import {
  MyTutorEarningsController,
  StaffTutorEarningsController,
} from './tutor-earnings.controller';
import { TutorEarningsService } from './tutor-earnings.service';
import { TutorCancellationTermsController } from './tutor-cancellation-terms.controller';
import { TutorCancellationTermsService } from './tutor-cancellation-terms.service';
import { TutorPayRequestsController } from './tutor-pay-requests.controller';
import {
  FamilyCurrencyChoicesController,
  FamilyCurrencyController,
  FamilyCurrencySettingsController,
} from './family-currencies.controller';
import { FamilyCurrenciesService } from './family-currencies.service';
import { FamilyCurrencyRequestsService } from './family-currency-requests.service';
import { TutorPayRequestsService } from './tutor-pay-requests.service';

@Module({
  imports: [AuthModule, PaymentProvidersModule, FxModule, SupportModule],
  controllers: [
    MyTutorEarningsController,
    StaffTutorEarningsController,
    TutorCancellationTermsController,
    TutorPayRequestsController,
    LegacyPaymentsController,
    FamilyCreditHistoryController,
    BillingAdjustmentsController,
    BillingLookupsController,
    ProviderReconciliationController,
    PaymentOptionSwitchController,
    PastDueController,
    FamilyStatementController,
    JoinCoverageController,
    BillingAuditController,
    BillingPricingController,
    PriceTableController,
    BillingStaffAreaController,
    BillingSettingsController,
    LessonBillingOutcomeController,
    FamilyRefundsController,
    StaffRefundsController,
    FamilyBillingController,
    MyBillingFamiliesController,
    CheckoutStateController,
    StaffBillingDocumentsController,
    StaffFamilyPaymentsController,
    FamilyCurrencySettingsController,
    FamilyCurrencyController,
    FamilyCurrencyChoicesController,
  ],
  providers: [
    AutomaticOffersService,
    BillingLookupsService,
    TutorEarningsService,
    TutorCancellationTermsService,
    TutorPayRequestsService,
    LegacyPaymentsService,
    BillingAdjustmentsService,
    StripeTaxRateService,
    ProviderReconciliationService,
    PaymentOptionSwitchService,
    PastDueService,
    JoinCoverageService,
    BillingPricingService,
    PriceTableService,
    BillingStaffAreaService,
    BillingSettingsService,
    LessonChargesService,
    CreditRefundsService,
    BillingDocumentsService,
    FamilyBillingService,
    FamilyCurrenciesService,
    FamilyCurrencyRequestsService,
  ],
  exports: [
    FamilyCurrenciesService,
    FamilyCurrencyRequestsService,
    BillingAdjustmentsService,
    BillingStaffAreaService,
    BillingSettingsService,
    ProviderReconciliationService,
    PastDueService,
    LessonChargesService,
    CreditRefundsService,
    BillingDocumentsService,
    FamilyBillingService,
  ],
})
export class BillingPricingModule {}
