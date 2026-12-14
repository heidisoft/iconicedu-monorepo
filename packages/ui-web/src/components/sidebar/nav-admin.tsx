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
  settings: Sliders,
  moderation: ShieldCheck,
  system: Activity,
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

/** How closely an entry matches the page: its longest matching path, or 0 for none. */
function matchLength(section: AdminMenuSectionVM, activePath: string) {
  return Math.max(
    0,
    ...[section.url, ...(section.activePaths ?? [])]
      .filter((path) => isUnder(activePath, path))
      .map((path) => path.length),
  );
}

/**
 * The Administration menu: one link per admin area. An entry is highlighted on any
 * page under its URL or its `activePaths`; the entry with the closest match wins, so
 * one area can own a page inside another's path.
 */
export function NavAdmin({
  label = 'Administration',
  sections,
  activePath,
  ...props
}: NavAdminProps) {
  const best = activePath
    ? Math.max(0, ...sections.map((section) => matchLength(section, activePath)))
    : 0;
  return (
    <SidebarGroup {...props}>
      <SidebarGroupLabel asChild className="uppercase">
        <span>{label}</span>
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {sections.map((section) => {
            const isActive =
              !!activePath && best > 0 && matchLength(section, activePath) === best;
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
