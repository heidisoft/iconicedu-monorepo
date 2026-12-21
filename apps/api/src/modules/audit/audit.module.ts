import { Global, Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

/** Global, so any module can record a change with AuditService (ADR-031). */
@Global()
@Module({
  imports: [AuthModule],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
