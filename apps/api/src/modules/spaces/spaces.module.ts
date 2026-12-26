import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { RemindersModule } from '@iconicedu/api/modules/reminders/reminders.module';
import { SchedulesModule } from '@iconicedu/api/modules/schedules/schedules.module';
import { AdminClassroomsReadService } from '@iconicedu/api/modules/spaces/admin-classrooms-read.service';
import { AdminLearningSpacesController } from '@iconicedu/api/modules/spaces/admin-learning-spaces.controller';
import { LearningSpaceLifecycleService } from '@iconicedu/api/modules/spaces/learning-space-lifecycle.service';
import { LearningSpaceWriteService } from '@iconicedu/api/modules/spaces/learning-space-write.service';
import { SpacesController } from '@iconicedu/api/modules/spaces/spaces.controller';
import { SpacesService } from '@iconicedu/api/modules/spaces/spaces.service';
import { LearningSpaceRelationsService } from '@iconicedu/api/modules/spaces/learning-space-relations.service';

@Module({
  imports: [AuthModule, RemindersModule, SchedulesModule],
  controllers: [SpacesController, AdminLearningSpacesController],
  providers: [
    SpacesService,
    LearningSpaceRelationsService,
    LearningSpaceLifecycleService,
    LearningSpaceWriteService,
    AdminClassroomsReadService,
  ],
  exports: [LearningSpaceLifecycleService],
})
export class SpacesModule {}
