'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AdminMenuSectionVM,
  CreateWorkspaceInput,
  CreateWorkspaceResult,
  DirectMessageContact,
  UserProfileVM,
} from '@iconicedu/shared-types';
import type { WorkspaceNavigation } from '@iconicedu/ui-web';

import type { AdminMenuOptions } from '@iconicedu/web/components/admin/admin-area-menu';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { openWorkspace } from '@iconicedu/web/lib/org/open-workspace';

/**
 * What the sidebar needs from the app: the admin areas and workspace creation for the
 * menu under the logo, and the API calls behind the direct message search.
 */
export function useWorkspaceNavigation({
  menu,
  sections,
  supabase,
  profile,
  canCreateWorkspace,
}: {
  menu: AdminMenuOptions;
  /** The admin areas the person may open; only staff see them. */
  sections: AdminMenuSectionVM[] | null;
  supabase: SupabaseClient;
  profile: UserProfileVM;
  /** An owner with the feature flag on; the API enforces both. */
  canCreateWorkspace: boolean;
}): WorkspaceNavigation {
  const router = useRouter();
  const { id: profileId, orgId } = profile.ids;
  const isStaff = profile.kind === 'staff';
  // Students are messaged by others; they have no directory to start from.
  const canStartMessages = profile.kind !== 'child';

  return React.useMemo(() => {
    const api = createApiClient(supabase);
    return {
      adminAreas: isStaff ? (sections ?? []) : [],
      canFindClassrooms:
        isStaff && adminPermissionCheck(menu.permissions)('classrooms.view'),
      directMessages: canStartMessages
        ? {
            loadContacts: () =>
              api.get<DirectMessageContact[]>('/channels/dm-contacts', {
                orgId,
                profileId,
                includeStaff: isStaff || undefined,
              }),
            start: async (contact: DirectMessageContact) => {
              const result = await api.post<{ channelId: string } | null | undefined>(
                '/channels/ensure-dm',
                { orgId, profileId, otherProfileId: contact.id },
              );
              if (!result) {
                throw new Error(`${contact.name} is no longer available for messaging.`);
              }
              router.push(`${menu.basePath}/dm/${result.channelId}`);
              // The sidebar's list comes from the layout, which a push does not reload.
              router.refresh();
            },
          }
        : undefined,
      createWorkspace: canCreateWorkspace
        ? async (input: CreateWorkspaceInput) => {
            const created = await api.post<CreateWorkspaceResult>(
              '/orgs/bootstrap',
              input,
            );
            openWorkspace(created.org.slug);
          }
        : undefined,
      open: (href: string) => router.push(href),
    };
  }, [
    canCreateWorkspace,
    canStartMessages,
    isStaff,
    menu,
    orgId,
    profileId,
    router,
    sections,
    supabase,
  ]);
}
