import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { StaffAssignmentsController } from './staff-assignments.controller';
import { StaffAssignmentsService } from './staff-assignments.service';

@Module({
  imports: [AuthModule],
  controllers: [StaffAssignmentsController],
  providers: [StaffAssignmentsService],
})
export class StaffAssignmentsModule {}
