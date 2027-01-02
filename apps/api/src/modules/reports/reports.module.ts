import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { BillingPricingModule } from '@iconicedu/api/modules/billing/billing-pricing.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [AuthModule, BillingPricingModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
