import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { StaffAssignmentsController } from './staff-assignments.controller';
import { StaffAssignmentsService } from './staff-assignments.service';
import { StaffWorkService } from './staff-work.service';

@Module({
  imports: [AuthModule],
  controllers: [StaffAssignmentsController],
  providers: [StaffAssignmentsService, StaffWorkService],
})
export class StaffAssignmentsModule {}
