import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { MessageReportsModule } from '@iconicedu/api/modules/message-reports/message-reports.module';
import { ConversationAuditController } from './conversation-audit.controller';
import { ConversationAuditService } from './conversation-audit.service';

@Module({
  imports: [AuthModule, MessageReportsModule],
  controllers: [ConversationAuditController],
  providers: [ConversationAuditService],
})
export class ConversationAuditModule {}
