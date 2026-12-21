'use client';

import * as React from 'react';
import { AppLink } from '@iconicedu/ui-web/providers/app-link';
import { MoreHorizontal, SquarePen, Trash2, Users } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@iconicedu/ui-web/ui/dropdown-menu';
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@iconicedu/ui-web/ui/sidebar';
import { Badge } from '@iconicedu/ui-web/ui/badge';
import {
  AvatarWithStatus,
  getAvatarLocationLabel,
  getAvatarRoleLabel,
} from '@iconicedu/ui-web/components/shared/avatar-with-status';
import { RoleNameIndicator } from '@iconicedu/ui-web/components/shared/role-name-indicator';
import type { ChannelVM } from '@iconicedu/shared-types';
import { getGroupMessageTitle } from '@iconicedu/ui-web/lib/direct-conversation';
import { getProfileDisplayName } from '@iconicedu/ui-web/lib/display-name';
import {
  getDirectMessageItemUnreadCount,
  getDirectMessageUnreadCount,
} from './sidebar-unread';
import { cn } from '@iconicedu/ui-web/lib/utils';

/** Stands in for one person's picture, so a group isn't mistaken for a private chat. */
export function GroupMessageIcon() {
  return (
    <span
      aria-hidden="true"
      className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
    >
      <Users className="size-4" />
    </span>
  );
}

export function NavDirectMessages({
  dms,
  currentUserId,
  activeChannelId,
  dashboardBasePath = '/',
  draftChannelIds,
  onSearch,
}: {
  dms: ChannelVM[];
  currentUserId: string;
  activeChannelId?: string | null;
  dashboardBasePath?: string;
  /** Channel ids with a saved, non-expired draft — shows a small "Draft" label. */
  draftChannelIds?: Set<string>;
  /** Opens the search that also starts new conversations; omit to hide it. */
  onSearch?: () => void;
}) {
  const { isMobile } = useSidebar();
  const totalUnreadCount = React.useMemo(
    () => getDirectMessageUnreadCount(dms, currentUserId),
    [dms, currentUserId],
  );
  const sortedDirectMessages = React.useMemo(() => {
    const getTimestamp = (value?: string | null) => {
      if (!value) return 0;
      const time = new Date(value).getTime();
      return Number.isNaN(time) ? 0 : time;
    };
    const getLatestMessageTimestamp = (channel: ChannelVM) => {
      const items = channel.collections.messages?.items ?? [];
      let latest = 0;
      items.forEach((message: ChannelVM['collections']['messages']['items'][number]) => {
        const time = getTimestamp(message.core.createdAt);
        if (time > latest) latest = time;
      });
      return latest;
    };

    return dms
      .map((channel, index) => ({ channel, index }))
      .sort((a, b) => {
        const aUnread = getDirectMessageItemUnreadCount(a.channel, currentUserId) > 0;
        const bUnread = getDirectMessageItemUnreadCount(b.channel, currentUserId) > 0;
        if (aUnread !== bUnread) {
          return aUnread ? -1 : 1;
        }

        const aActivity = Math.max(
          getLatestMessageTimestamp(a.channel),
          getTimestamp(a.channel.collections.readState?.lastReadAt),
        );
        const bActivity = Math.max(
          getLatestMessageTimestamp(b.channel),
          getTimestamp(b.channel.collections.readState?.lastReadAt),
        );
        if (aActivity === bActivity) {
          return a.index - b.index;
        }
        return bActivity - aActivity;
      })
      .map(({ channel }) => channel);
  }, [currentUserId, dms]);
  const [shouldAnimateUnread, setShouldAnimateUnread] = React.useState(false);
  const previousUnreadCountRef = React.useRef(totalUnreadCount);
  const hasInitializedRef = React.useRef(false);

  React.useEffect(() => {
    if (!hasInitializedRef.current) {
      previousUnreadCountRef.current = totalUnreadCount;
      hasInitializedRef.current = true;
      return;
    }

    if (totalUnreadCount <= previousUnreadCountRef.current) {
      previousUnreadCountRef.current = totalUnreadCount;
      return;
    }

    previousUnreadCountRef.current = totalUnreadCount;
    setShouldAnimateUnread(true);

    const timeout = window.setTimeout(() => {
      setShouldAnimateUnread(false);
    }, 1200);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [totalUnreadCount]);

  return (
    <SidebarGroup>
      <SidebarGroupLabel className="uppercase">
        <span className="inline-flex items-center gap-2">
          <span>Direct Messages</span>
          {totalUnreadCount > 0 ? (
            <Badge
              data-unread-animated={shouldAnimateUnread ? 'true' : 'false'}
              className={cn(
                'h-4 px-1.5 text-[10px] bg-destructive text-white',
                shouldAnimateUnread ? 'animate-pulse' : '',
              )}
            >
              {totalUnreadCount}
            </Badge>
          ) : null}
        </span>
      </SidebarGroupLabel>
      {onSearch ? (
        <SidebarGroupAction title="Search or start a message" onClick={onSearch}>
          <SquarePen />
          <span className="sr-only">Search or start a message</span>
        </SidebarGroupAction>
      ) : null}
      {onSearch && dms.length === 0 ? (
        <SidebarMenu className="group-data-[collapsible=icon]:hidden">
          <SidebarMenuItem>
            <SidebarMenuButton className="text-muted-foreground" onClick={onSearch}>
              <SquarePen />
              <span>Start a conversation</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      ) : null}
      <SidebarMenu className="max-h-72 overflow-y-auto">
        {sortedDirectMessages.map((item) => {
          const isActive = item.ids.id === activeChannelId;
          const otherParticipant =
            item.collections.participants.find(
              (participant) => participant.ids.accountId !== currentUserId,
            ) ?? item.collections.participants[0];
          const messageItems = item.collections.messages?.items ?? [];
          const latestMessage = messageItems[messageItems.length - 1];
          const senderFallbackProfile = latestMessage?.core.sender?.profile;
          const fallback = item.basics.topic ?? 'User';
          const isGroup = item.basics.kind === 'group_dm';
          const name = isGroup
            ? getGroupMessageTitle(item, currentUserId)
            : getProfileDisplayName(
                otherParticipant?.profile ?? senderFallbackProfile,
                fallback,
              );
          const unreadCount = getDirectMessageItemUnreadCount(item, currentUserId);
          return (
            <SidebarMenuItem key={item.ids.id} className="py-0.5">
              <SidebarMenuButton
                asChild
                isActive={isActive}
                className="px-2.5 group-data-[collapsible=icon]:justify-center"
              >
                <AppLink href={`${dashboardBasePath}/dm/${item.ids.id}`}>
                  {isGroup ? (
                    <GroupMessageIcon />
                  ) : (
                    <AvatarWithStatus
                      accountId={otherParticipant?.ids.accountId}
                      profileId={otherParticipant?.ids.id}
                      name={name}
                      avatar={otherParticipant?.profile.avatar}
                      presence={otherParticipant?.presence}
                      themeKey={otherParticipant?.ui?.themeKey}
                      roleLabel={getAvatarRoleLabel(otherParticipant?.kind)}
                      timezone={otherParticipant?.prefs?.timezone ?? null}
                      locationLabel={getAvatarLocationLabel(otherParticipant?.location)}
                      about={otherParticipant?.profile.bio ?? null}
                      sizeClassName="size-7"
                      statusClassName="bottom-0 right-0 h-2 w-2 border border-background"
                      fallbackClassName="text-xs font-medium"
                    />
                  )}
                  <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
                    <div className="truncate text-sm font-medium">
                      <RoleNameIndicator
                        name={name}
                        role={isGroup ? undefined : otherParticipant?.kind}
                        textClassName="truncate"
                      />
                    </div>
                    {!isGroup &&
                      (otherParticipant?.presence?.state?.emoji ||
                        otherParticipant?.presence?.state?.text) && (
                        <div className="truncate text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5">
                            {otherParticipant?.presence?.state?.emoji ? (
                              <span>{otherParticipant.presence.state.emoji}</span>
                            ) : null}
                            {otherParticipant?.presence?.state?.text ? (
                              <span className="truncate">
                                {otherParticipant.presence.state.text}
                              </span>
                            ) : null}
                          </span>
                        </div>
                      )}
                  </div>
                  {(unreadCount > 0 || draftChannelIds?.has(item.ids.id)) && (
                    <span className="ml-auto flex items-center gap-1.5">
                      {draftChannelIds?.has(item.ids.id) ? (
                        <span className="text-[10px] font-medium text-muted-foreground group-data-[collapsible=icon]:hidden">
                          Draft
                        </span>
                      ) : null}
                      {unreadCount > 0 && (
                        <Badge className="h-5 px-1.5 text-[10px] group-data-[collapsible=icon]:hidden">
                          {unreadCount}
                        </Badge>
                      )}
                    </span>
                  )}
                </AppLink>
              </SidebarMenuButton>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuAction showOnHover>
                    <MoreHorizontal />
                    <span className="sr-only">More</span>
                  </SidebarMenuAction>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  className="w-56"
                  side={isMobile ? 'bottom' : 'right'}
                  align={isMobile ? 'end' : 'start'}
                >
                  <DropdownMenuItem>
                    <Trash2 className="text-muted-foreground" />
                    <span>Remove</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}
