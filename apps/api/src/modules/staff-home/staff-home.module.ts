import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { BillingPricingModule } from '@iconicedu/api/modules/billing/billing-pricing.module';
import { StaffHomeController } from './staff-home.controller';
import { StaffHomeService } from './staff-home.service';

@Module({
  imports: [AuthModule, BillingPricingModule],
  controllers: [StaffHomeController],
  providers: [StaffHomeService],
})
export class StaffHomeModule {}
