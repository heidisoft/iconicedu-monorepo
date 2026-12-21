import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { DefaultFamilyLeadService } from './default-family-lead.service';
import { FamilyContactsService } from './family-contacts.service';
import { StaffAssignmentsController } from './staff-assignments.controller';
import { StaffAssignmentsService } from './staff-assignments.service';
import { StaffCoverService } from './staff-cover.service';
import { StaffWorkService } from './staff-work.service';

@Module({
  imports: [AuthModule],
  controllers: [StaffAssignmentsController],
  providers: [
    DefaultFamilyLeadService,
    FamilyContactsService,
    StaffAssignmentsService,
    StaffCoverService,
    StaffWorkService,
  ],
})
export class StaffAssignmentsModule {}
