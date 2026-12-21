import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { ChannelsService } from '@iconicedu/api/modules/channels/channels.service';
import { ChannelsController } from '@iconicedu/api/modules/channels/channels.controller';
import { AdminChannelsController } from '@iconicedu/api/modules/channels/admin-channels.controller';
import { AdminChannelsService } from '@iconicedu/api/modules/channels/admin-channels.service';
import { AdminChannelWriteService } from '@iconicedu/api/modules/channels/admin-channel-write.service';
import { ThreadsModule } from '@iconicedu/api/modules/threads/threads.module';
import { SpacesModule } from '@iconicedu/api/modules/spaces/spaces.module';

@Module({
  imports: [AuthModule, ThreadsModule, SpacesModule],
  providers: [ChannelsService, AdminChannelsService, AdminChannelWriteService],
  controllers: [ChannelsController, AdminChannelsController],
})
export class ChannelsModule {}
