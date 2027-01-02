import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { MessageReportsController } from './message-reports.controller';
import { MessageReportsService } from './message-reports.service';

@Module({
  imports: [AuthModule],
  controllers: [MessageReportsController],
  providers: [MessageReportsService],
  exports: [MessageReportsService],
})
export class MessageReportsModule {}
