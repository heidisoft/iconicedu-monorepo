'use client';

import * as React from 'react';
import { AppLink } from '@iconicedu/ui-web/providers/app-link';
import { ChevronDown, ChevronUp } from 'lucide-react';

import type { ChannelVM, ChildProfileVM } from '@iconicedu/shared-types';
import {
  AvatarWithStatus,
  getAvatarLocationLabel,
  getAvatarRoleLabel,
} from '@iconicedu/ui-web/components/shared/avatar-with-status';
import { getGroupMessageTitle } from '@iconicedu/ui-web/lib/direct-conversation';
import { getProfileDisplayName } from '@iconicedu/ui-web/lib/display-name';
import { GroupMessageIcon } from './nav-direct-messages';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@iconicedu/ui-web/ui/collapsible';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@iconicedu/ui-web/ui/sidebar';

export function NavSupervisedDirectMessages({
  child,
  dms,
  isOpen,
  onOpenChange,
  activeChannelId,
  dashboardBasePath = '/',
}: {
  child: ChildProfileVM;
  dms: ChannelVM[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  activeChannelId?: string | null;
  dashboardBasePath?: string;
}) {
  return (
    <SidebarGroup className="py-0 group-data-[collapsible=icon]:hidden">
      <Collapsible open={isOpen} onOpenChange={onOpenChange}>
        <CollapsibleTrigger asChild>
          <SidebarGroupLabel className="flex cursor-pointer items-center gap-2 rounded-md rounded-b-none px-2 py-1 uppercase">
            <AvatarWithStatus
              accountId={child.ids.accountId}
              profileId={child.ids.id}
              name={getProfileDisplayName(child.profile)}
              avatar={child.profile.avatar}
              showStatus={false}
              themeKey={child.ui?.themeKey ?? null}
              sizeClassName="size-5"
              fallbackClassName="text-[10px] font-semibold leading-none uppercase"
            />
            <span className="flex-1">
              {getProfileDisplayName(child.profile).split(' ')[0]}
            </span>
            {isOpen ? (
              <ChevronUp className="size-4" />
            ) : (
              <ChevronDown className="size-4" />
            )}
          </SidebarGroupLabel>
        </CollapsibleTrigger>
        <CollapsibleContent className="rounded-md rounded-t-none">
          <SidebarMenu>
            {dms.map((item) => {
              const isActive = item.ids.id === activeChannelId;
              const otherParticipant =
                item.collections.participants.find(
                  (participant) => participant.ids.accountId !== child.ids.accountId,
                ) ?? item.collections.participants[0];
              const fallback = item.basics.topic ?? 'User';
              const isGroup = item.basics.kind === 'group_dm';
              const name = isGroup
                ? getGroupMessageTitle(item, child.ids.accountId)
                : getProfileDisplayName(otherParticipant?.profile, fallback);

              return (
                <SidebarMenuItem key={item.ids.id} className="py-1">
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
                          locationLabel={getAvatarLocationLabel(
                            otherParticipant?.location,
                          )}
                          about={otherParticipant?.profile.bio ?? null}
                          sizeClassName="size-7"
                          statusClassName="bottom-0 right-0 h-2 w-2 border border-background"
                          fallbackClassName="text-xs font-medium"
                        />
                      )}
                      <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
                        <div className="truncate text-sm font-medium">{name}</div>
                      </div>
                    </AppLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </CollapsibleContent>
      </Collapsible>
    </SidebarGroup>
  );
}
