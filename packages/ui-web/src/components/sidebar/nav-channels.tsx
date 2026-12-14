'use client';

import * as React from 'react';
import type { ChannelVM } from '@iconicedu/shared-types';
import { Hash } from 'lucide-react';

import { ThemedIconBadge } from '@iconicedu/ui-web/components/shared/themed-icon';
import { CHANNEL_TOPIC_ICON_MAP } from '@iconicedu/ui-web/lib/icons';
import { AppLink } from '@iconicedu/ui-web/providers/app-link';
import { Badge } from '@iconicedu/ui-web/ui/badge';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@iconicedu/ui-web/ui/sidebar';
import { getChannelUnreadCount } from './sidebar-unread';

function channelIcon(iconKey?: string | null) {
  return (
    (
      CHANNEL_TOPIC_ICON_MAP as Record<
        string,
        React.ComponentProps<typeof ThemedIconBadge>['icon']
      >
    )[iconKey ?? ''] ?? Hash
  );
}

/** Organization channels the person can open, such as Live Support. */
export function NavChannels({
  channels,
  activeChannelId,
  dashboardBasePath = '/',
  draftChannelIds,
}: {
  channels: ChannelVM[];
  activeChannelId?: string | null;
  dashboardBasePath?: string;
  draftChannelIds?: Set<string>;
}) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel className="uppercase">Channels</SidebarGroupLabel>
      <SidebarMenu>
        {channels.map((channel) => {
          const unreadCount = getChannelUnreadCount(channel);
          const hasDraft = draftChannelIds?.has(channel.ids.id);
          return (
            <SidebarMenuItem key={channel.ids.id}>
              <SidebarMenuButton
                asChild
                tooltip={channel.basics.topic}
                isActive={channel.ids.id === activeChannelId}
                className="px-2.5 group-data-[collapsible=icon]:justify-center"
              >
                <AppLink href={`${dashboardBasePath}/c/${channel.ids.id}`}>
                  <ThemedIconBadge
                    icon={channelIcon(channel.basics.iconKey)}
                    themeKey={channel.ui?.themeKey ?? null}
                    size="sm"
                    className="shrink-0 rounded-full"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium group-data-[collapsible=icon]:hidden">
                    {channel.basics.topic}
                  </span>
                  {hasDraft ? (
                    <span className="text-muted-foreground text-[10px] font-medium group-data-[collapsible=icon]:hidden">
                      Draft
                    </span>
                  ) : null}
                  {unreadCount > 0 ? (
                    <Badge className="h-5 px-1.5 text-[10px] group-data-[collapsible=icon]:hidden">
                      {unreadCount}
                    </Badge>
                  ) : null}
                </AppLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}
