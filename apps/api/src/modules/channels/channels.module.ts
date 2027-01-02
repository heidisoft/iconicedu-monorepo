import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { ChannelsService } from '@iconicedu/api/modules/channels/channels.service';
import { ChannelFilesService } from '@iconicedu/api/modules/channels/channel-files.service';
import { ChannelRowsService } from '@iconicedu/api/modules/channels/channel-rows.service';
import { ChannelsController } from '@iconicedu/api/modules/channels/channels.controller';
import { AdminChannelsController } from '@iconicedu/api/modules/channels/admin-channels.controller';
import { AdminChannelsService } from '@iconicedu/api/modules/channels/admin-channels.service';
import { AdminChannelWriteService } from '@iconicedu/api/modules/channels/admin-channel-write.service';
import { GroupMessagesController } from '@iconicedu/api/modules/channels/group-messages.controller';
import { GroupMessagesService } from '@iconicedu/api/modules/channels/group-messages.service';
import { ThreadsModule } from '@iconicedu/api/modules/threads/threads.module';
import { SpacesModule } from '@iconicedu/api/modules/spaces/spaces.module';

@Module({
  imports: [AuthModule, ThreadsModule, SpacesModule],
  providers: [
    ChannelsService,
    ChannelFilesService,
    ChannelRowsService,
    GroupMessagesService,
    AdminChannelsService,
    AdminChannelWriteService,
  ],
  controllers: [GroupMessagesController, ChannelsController, AdminChannelsController],
})
export class ChannelsModule {}
