import { LiveSessionQualityController } from './live-session-quality.controller';
import { LiveSessionQualityService } from './live-session-quality.service';
import { LiveSessionAttendanceService } from './live-session-attendance.service';
import { ScreenAnnotationsService } from '../screen-annotations/screen-annotations.service';
import {
  ScreenAnnotationsController,
  GuestScreenAnnotationsController,
} from '../screen-annotations/screen-annotations.controller';
import { ClassroomMeetingSettingsService } from './classroom-meeting-settings.service';
import { ClassroomMeetingSettingsController } from './classroom-meeting-settings.controller';
import { Module } from '@nestjs/common';
import { JoinCoverageService } from '@iconicedu/api/modules/billing/join-coverage.service';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { LiveSessionsService } from '@iconicedu/api/modules/live-sessions/live-sessions.service';
import { LiveSessionsController } from '@iconicedu/api/modules/live-sessions/live-sessions.controller';
import { LiveSessionsPublicController } from '@iconicedu/api/modules/live-sessions/live-sessions-public.controller';
import { LiveSessionWebhooksController } from '@iconicedu/api/modules/live-sessions/live-session-webhooks.controller';

@Module({
  imports: [AuthModule],
  providers: [
    LiveSessionQualityService,
    LiveSessionAttendanceService,
    ScreenAnnotationsService,
    LiveSessionsService,
    ClassroomMeetingSettingsService,
    JoinCoverageService,
  ],
  controllers: [
    LiveSessionQualityController,
    GuestScreenAnnotationsController,
    ScreenAnnotationsController,
    LiveSessionsController,
    LiveSessionsPublicController,
    LiveSessionWebhooksController,
    ClassroomMeetingSettingsController,
  ],
})
export class LiveSessionsModule {}
