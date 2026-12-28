import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { SupportController } from './support.controller';
import { MessagesModule } from '@iconicedu/api/modules/messages/messages.module';
import { SupportCasesService } from './support-cases.service';
import { SupportService } from './support.service';

@Module({
  imports: [AuthModule, MessagesModule],
  controllers: [SupportController],
  providers: [SupportService, SupportCasesService],
  exports: [SupportService, SupportCasesService],
})
export class SupportModule {}
