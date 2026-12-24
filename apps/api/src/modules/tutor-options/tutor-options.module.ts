import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { TutorOptionsController } from './tutor-options.controller';
import { TutorOptionsService } from './tutor-options.service';

@Module({
  imports: [AuthModule],
  controllers: [TutorOptionsController],
  providers: [TutorOptionsService],
})
export class TutorOptionsModule {}
