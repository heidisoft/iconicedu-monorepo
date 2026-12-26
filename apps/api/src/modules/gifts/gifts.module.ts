import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { PaymentProvidersModule } from '@iconicedu/api/modules/payments/payment-providers.module';
import { GiftsController } from './gifts.controller';
import { GiftsService } from './gifts.service';

/** ADR-033: gifts from families to tutors. */
@Module({
  imports: [AuthModule, PaymentProvidersModule],
  controllers: [GiftsController],
  providers: [GiftsService],
})
export class GiftsModule {}
