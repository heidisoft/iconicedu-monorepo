import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { ConversationAuditController } from './conversation-audit.controller';
import { ConversationAuditService } from './conversation-audit.service';

@Module({
  imports: [AuthModule],
  controllers: [ConversationAuditController],
  providers: [ConversationAuditService],
})
export class ConversationAuditModule {}
