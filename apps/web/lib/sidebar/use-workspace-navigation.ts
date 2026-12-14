'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DirectMessageContact, UserProfileVM } from '@iconicedu/shared-types';
import type { WorkspaceNavigation } from '@iconicedu/ui-web';

import {
  buildAdminAreaGroups,
  type AdminMenuOptions,
} from '@iconicedu/web/components/admin/admin-area-menu';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

const SETTINGS_GROUP_LABELS: Record<string, string> = {
  Organization: 'Organization settings',
  Payments: 'Payment settings',
};

/**
 * What the sidebar needs from the app: the Settings pages for the menu under the logo,
 * and the API calls behind the direct message search.
 */
export function useWorkspaceNavigation({
  menu,
  supabase,
  profile,
}: {
  menu: AdminMenuOptions;
  supabase: SupabaseClient;
  profile: UserProfileVM;
}): WorkspaceNavigation {
  const router = useRouter();
  const { id: profileId, orgId } = profile.ids;
  const isStaff = profile.kind === 'staff';
  // Students are messaged by others; they have no directory to start from.
  const canStartMessages = profile.kind !== 'child';

  return React.useMemo(() => {
    const api = createApiClient(supabase);
    return {
      settingsGroups: isStaff
        ? buildAdminAreaGroups('settings', menu).map((group) => ({
            ...group,
            label: SETTINGS_GROUP_LABELS[group.label] ?? group.label,
          }))
        : [],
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
      open: (href: string) => router.push(href),
    };
  }, [canStartMessages, isStaff, menu, orgId, profileId, router, supabase]);
}
