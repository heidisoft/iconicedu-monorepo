'use client';

import * as React from 'react';
import type { DirectMessageContact } from '@iconicedu/shared-types';
import { ChevronsUpDown } from 'lucide-react';

import { SiteLogoWithName } from '@iconicedu/ui-web/components/branding/site-logo-wt-name';
import { AppLink } from '@iconicedu/ui-web/providers/app-link';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@iconicedu/ui-web/ui/dropdown-menu';
import { SidebarMenuButton, useSidebar } from '@iconicedu/ui-web/ui/sidebar';

export type WorkspaceMenuGroup = {
  label: string;
  items: ReadonlyArray<{
    id: string;
    label: string;
    href: string;
    icon?: React.ComponentType<{ className?: string }>;
  }>;
};

/** What the app supplies for the menu under the logo and the sidebar's searches. */
export type WorkspaceNavigation = {
  /** Settings pages the person may open, for the menu under the logo. */
  settingsGroups: WorkspaceMenuGroup[];
  /** Staff who may see every classroom can search all of them. */
  canFindClassrooms: boolean;
  /** Absent when the person cannot start a conversation. */
  directMessages?: {
    loadContacts: () => Promise<DirectMessageContact[]>;
    /** Opens the conversation, creating it first if needed. Rejects with a message to show. */
    start: (contact: DirectMessageContact) => Promise<void>;
  };
  open: (href: string) => void;
};

function isOnPage(href: string, activePath?: string | null) {
  const path = href.split('?')[0];
  return activePath === path || Boolean(activePath?.startsWith(`${path}/`));
}

/** The logo as a menu holding the organization's settings; a plain logo without any. */
export function WorkspaceMenu({
  groups,
  activePath,
}: {
  groups: WorkspaceMenuGroup[];
  activePath?: string | null;
}) {
  const { isMobile, setOpenMobile } = useSidebar();
  const buttonClassName =
    'bg-transparent group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0';

  if (groups.length === 0) {
    return (
      <SidebarMenuButton className={buttonClassName} size="lg">
        <SiteLogoWithName />
      </SidebarMenuButton>
    );
  }

  const isActive = groups.some((group) =>
    group.items.some((item) => isOnPage(item.href, activePath)),
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton
          className={buttonClassName}
          size="lg"
          isActive={isActive}
          aria-label="ICONIC Academy settings menu"
        >
          <SiteLogoWithName />
          <ChevronsUpDown className="text-muted-foreground ml-auto size-4 group-data-[collapsible=icon]:hidden" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-(--radix-dropdown-menu-trigger-width) min-w-60"
        side={isMobile ? 'bottom' : 'right'}
        align="start"
      >
        {groups.map((group, index) => (
          <React.Fragment key={group.label}>
            {index > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
              {group.items.map((item) => (
                <DropdownMenuItem key={item.id} asChild>
                  <AppLink href={item.href} onClick={() => setOpenMobile(false)}>
                    {item.icon ? <item.icon className="text-muted-foreground" /> : null}
                    <span>{item.label}</span>
                  </AppLink>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
