'use client';

import * as React from 'react';
import type {
  AdminMenuIconKey,
  AdminMenuSectionVM,
  CreateWorkspaceInput,
  DirectMessageContact,
  SidebarOrganizationSwitchItemVM,
} from '@iconicedu/shared-types';
import {
  Activity,
  CalendarCheck,
  ChartColumn,
  LifeBuoy,
  Check,
  ChevronsUpDown,
  ClipboardList,
  Landmark,
  Layers,
  MessagesSquare,
  Plus,
  Shield,
  ShieldCheck,
  Sliders,
  Users,
} from 'lucide-react';

import { CreateWorkspaceDialog } from '@iconicedu/ui-web/components/sidebar/create-workspace-dialog';
import { SiteLogoWithName } from '@iconicedu/ui-web/components/branding/site-logo-wt-name';
import { cn } from '@iconicedu/ui-web/lib/utils';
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

const AREA_ICONS: Record<
  AdminMenuIconKey,
  React.ComponentType<{ className?: string }>
> = {
  users: Users,
  learning_spaces: Layers,
  class_schedules: CalendarCheck,
  channels: Shield,
  settings: Sliders,
  moderation: ShieldCheck,
  community: MessagesSquare,
  system: Activity,
  assessments: ClipboardList,
  billing: Landmark,
  reports: ChartColumn,
  support: LifeBuoy,
};

/** What the app supplies for the menu under the logo and the sidebar's searches. */
export type WorkspaceNavigation = {
  /** Admin areas the person may open, for the menu under the logo. */
  adminAreas: AdminMenuSectionVM[];
  /** Staff who may see every classroom can search all of them. */
  canFindClassrooms: boolean;
  /** Absent when the person cannot start a conversation. */
  directMessages?: {
    loadContacts: () => Promise<DirectMessageContact[]>;
    /** Opens the conversation, creating it first if needed. Rejects with a message to show. */
    start: (contact: DirectMessageContact) => Promise<void>;
  };
  /** Creates a workspace and opens it. Absent unless the person is an owner. */
  createWorkspace?: (input: CreateWorkspaceInput) => Promise<void>;
  open: (href: string) => void;
};

/** How closely an area matches the page: its longest matching path, or 0 for none. */
function matchLength(area: AdminMenuSectionVM, activePath: string) {
  return Math.max(
    0,
    ...[area.url, ...(area.activePaths ?? [])]
      .filter((path) => activePath === path || activePath.startsWith(`${path}/`))
      .map((path) => path.length),
  );
}

/** The area the page belongs to. The closest match wins: System has pages under Settings' path. */
function findActiveArea(areas: AdminMenuSectionVM[], activePath?: string | null) {
  if (!activePath) return null;
  return areas.reduce<{ area: AdminMenuSectionVM | null; length: number }>(
    (best, area) => {
      const length = matchLength(area, activePath);
      return length > best.length ? { area, length } : best;
    },
    { area: null, length: 0 },
  ).area;
}

/** Workspaces have no logo of their own yet, so their initials stand in for one. */
function WorkspaceInitials({ name }: { name: string }) {
  const words = name.trim().split(/\s+/);
  const letters =
    words.length > 1 ? words.slice(0, 2).map(([first]) => first) : [name[0]];
  return (
    <span
      aria-hidden="true"
      className="bg-primary/15 text-foreground flex size-6 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold uppercase"
    >
      {letters.join('')}
    </span>
  );
}

/**
 * The logo as the workspace menu: the person's workspaces, creating another, and a link
 * to each of the current one's admin areas, whose own pages are in the area's side menu.
 * With one workspace and nothing to administer it is a plain logo.
 */
export function WorkspaceMenu({
  workspaces,
  areas,
  activePath,
  onCreate,
  ownerEmail,
}: {
  workspaces: SidebarOrganizationSwitchItemVM[];
  areas: AdminMenuSectionVM[];
  activePath?: string | null;
  onCreate?: (input: CreateWorkspaceInput) => Promise<void>;
  /** Suggested as a new workspace's contact email. */
  ownerEmail?: string | null;
}) {
  const { setOpenMobile } = useSidebar();
  const [isCreateOpen, setIsCreateOpen] = React.useState(false);
  const buttonClassName =
    'bg-transparent group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0';
  const current = workspaces.find((workspace) => workspace.isCurrent);

  if (areas.length === 0 && workspaces.length < 2 && !onCreate) {
    return (
      <SidebarMenuButton className={buttonClassName} size="lg">
        <SiteLogoWithName name={current?.name} />
      </SidebarMenuButton>
    );
  }

  const activeArea = findActiveArea(areas, activePath);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton
            className={buttonClassName}
            size="lg"
            isActive={activeArea !== null}
            aria-label={`${current?.name ?? 'ICONIC Academy'} workspace menu`}
          >
            <SiteLogoWithName name={current?.name} />
            <ChevronsUpDown className="text-muted-foreground ml-auto size-4 group-data-[collapsible=icon]:hidden" />
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="max-h-(--radix-dropdown-menu-content-available-height) w-(--radix-dropdown-menu-trigger-width) min-w-60 overflow-y-auto"
          side="bottom"
          align="start"
        >
          {workspaces.length > 0 ? (
            <DropdownMenuGroup aria-label="Workspaces">
              {workspaces.map((workspace) => (
                <DropdownMenuItem key={workspace.id} className="cursor-pointer" asChild>
                  {/* Not an AppLink: a full load leaves nothing of the old workspace behind. */}
                  <a
                    href={workspace.url}
                    aria-current={workspace.isCurrent ? 'true' : undefined}
                    className={cn(workspace.isCurrent && 'bg-accent font-medium')}
                  >
                    <WorkspaceInitials name={workspace.name} />
                    <span className="truncate">{workspace.name}</span>
                    {workspace.isCurrent ? <Check className="ml-auto" /> : null}
                  </a>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          ) : null}
          {onCreate ? (
            <>
              {workspaces.length > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                className="cursor-pointer"
                onSelect={() => setIsCreateOpen(true)}
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-dashed">
                  <Plus className="text-muted-foreground size-3.5" />
                </span>
                <span>Create workspace</span>
              </DropdownMenuItem>
            </>
          ) : null}
          {areas.length > 0 ? (
            <>
              {workspaces.length > 0 || onCreate ? <DropdownMenuSeparator /> : null}
              <DropdownMenuLabel>Administration</DropdownMenuLabel>
            </>
          ) : null}
          {areas.map((area) => {
            const Icon = AREA_ICONS[area.iconKey];
            const isActive = area === activeArea;
            return (
              <DropdownMenuItem key={area.title} className="cursor-pointer" asChild>
                <AppLink
                  href={area.url}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(isActive && 'bg-accent font-medium')}
                  onClick={() => setOpenMobile(false)}
                >
                  <Icon className="text-muted-foreground" />
                  <span>{area.title}</span>
                </AppLink>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {onCreate ? (
        <CreateWorkspaceDialog
          open={isCreateOpen}
          onOpenChange={setIsCreateOpen}
          onCreate={onCreate}
          ownerEmail={ownerEmail}
        />
      ) : null}
    </>
  );
}
