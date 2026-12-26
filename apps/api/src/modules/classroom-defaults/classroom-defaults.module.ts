import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { ClassroomDefaultsController } from './classroom-defaults.controller';
import { ClassroomDefaultsService } from './classroom-defaults.service';

@Module({
  imports: [AuthModule],
  controllers: [ClassroomDefaultsController],
  providers: [ClassroomDefaultsService],
})
export class ClassroomDefaultsModule {}
