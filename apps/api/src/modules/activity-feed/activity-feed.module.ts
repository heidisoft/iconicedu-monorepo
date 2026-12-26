import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { ActivityFeedController } from '@iconicedu/api/modules/activity-feed/activity-feed.controller';
import { ActivityFeedQueryService } from '@iconicedu/api/modules/activity-feed/activity-feed-query.service';
import { AdminJobActivityService } from '@iconicedu/api/modules/activity-feed/admin-job-activity.service';
import { ActivitySuppressionController } from '@iconicedu/api/modules/activity-feed/activity-suppression.controller';
import { ActivitySuppressionService } from '@iconicedu/api/modules/activity-feed/activity-suppression.service';

@Module({
  imports: [AuthModule],
  controllers: [ActivityFeedController, ActivitySuppressionController],
  providers: [
    ActivityFeedQueryService,
    AdminJobActivityService,
    ActivitySuppressionService,
  ],
})
export class ActivityFeedModule {}
