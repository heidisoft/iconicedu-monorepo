import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { FxController } from './fx.controller';
import { FxRatesService } from './fx-rates.service';

@Module({
  imports: [AuthModule],
  controllers: [FxController],
  providers: [
    {
      // A factory, so tests can pass their own fetch as the second argument.
      provide: FxRatesService,
      useFactory: (prisma: PrismaService) => new FxRatesService(prisma),
      inject: [PrismaService],
    },
  ],
  exports: [FxRatesService],
})
export class FxModule {}
