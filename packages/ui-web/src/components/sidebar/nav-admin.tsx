'use client';

import * as React from 'react';
import { AppLink } from '@iconicedu/ui-web/providers/app-link';
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@iconicedu/ui-web/ui/sidebar';
import {
  Activity,
  CalendarCheck,
  ClipboardList,
  Landmark,
  Layers,
  Shield,
  ShieldCheck,
  Sliders,
  Users,
} from 'lucide-react';
import type { AdminMenuIconKey, AdminMenuSectionVM } from '@iconicedu/shared-types';
export type { AdminMenuSectionVM };

const ADMIN_MENU_ICON_MAP: Record<
  AdminMenuIconKey,
  React.ComponentType<{ className?: string }>
> = {
  users: Users,
  learning_spaces: Layers,
  class_schedules: CalendarCheck,
  channels: Shield,
  activity: Activity,
  moderation: ShieldCheck,
  system: Sliders,
  assessments: ClipboardList,
  billing: Landmark,
};

type NavAdminProps = {
  label?: string;
  sections: AdminMenuSectionVM[];
  activePath?: string | null;
} & React.ComponentPropsWithoutRef<typeof SidebarGroup>;

function isUnder(activePath: string, path: string) {
  return (
    activePath === path || activePath.startsWith(path.endsWith('/') ? path : `${path}/`)
  );
}

/**
 * The Administration menu: one link per admin area. An entry is highlighted on any
 * page under its URL or its `activePaths`.
 */
export function NavAdmin({
  label = 'Administration',
  sections,
  activePath,
  ...props
}: NavAdminProps) {
  return (
    <SidebarGroup {...props}>
      <SidebarGroupLabel asChild className="uppercase">
        <span>{label}</span>
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {sections.map((section) => {
            const isActive = activePath
              ? [section.url, ...(section.activePaths ?? [])].some((path) =>
                  isUnder(activePath, path),
                )
              : false;
            const Icon = ADMIN_MENU_ICON_MAP[section.iconKey] ?? Users;
            return (
              <SidebarMenuItem key={section.title}>
                <SidebarMenuButton asChild isActive={isActive}>
                  <AppLink
                    href={section.url}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    <Icon className="size-4" />
                    <span>{section.title}</span>
                  </AppLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
