'use client';

import * as React from 'react';
import type {
  OrgRoleMemberVM,
  OrgRolesOverviewResponse,
  RoleKey,
} from '@iconicedu/shared-types';
import { Button, Tabs, TabsContent, toast } from '@iconicedu/ui-web';
import { KeyRound, Users } from 'lucide-react';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import {
  AdminEditorTabList,
  useAdminEditorTab,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminListSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { RoleMembersPanel, type RoleMemberActions } from './role-members-panel';
import {
  RolesMatrix,
  type BuiltinRoleActions,
  type SaveCustomRole,
} from './role-definitions-panel';
import { roleLabel } from './role-labels';

type RolesManagementDashboardProps = {
  orgId: string;
  showOrganizationGrants?: boolean;
};

const TAB_IDS = ['members', 'roles'] as const;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiHttpError || error instanceof Error
    ? error.message
    : fallback;
}

/**
 * Settings → Roles & permissions: who holds which role (members), and what each role
 * can do (built-in matrix and custom roles). apps/api enforces every rule shown here.
 */
export function RolesManagementDashboard({
  orgId,
  showOrganizationGrants = false,
}: RolesManagementDashboardProps) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const base = `/org-roles/${encodeURIComponent(orgId)}`;
  const [overview, setOverview] = React.useState<OrgRolesOverviewResponse | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [tab, setTab] = useAdminEditorTab(TAB_IDS, 'members');

  const load = React.useCallback(async () => {
    try {
      const next = await api.get<OrgRolesOverviewResponse>(
        base,
        {},
        { cache: 'no-store' },
      );
      setOverview(next);
      setLoadError(null);
    } catch (error) {
      setLoadError(
        error instanceof ApiHttpError && error.status === 403
          ? 'You need the Roles & permissions permission to manage roles.'
          : errorMessage(error, 'Could not load roles.'),
      );
    }
  }, [api, base]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const member = (accountId: string) =>
    `${base}/members/${encodeURIComponent(accountId)}`;

  const actions: RoleMemberActions = {
    async setRole(target: OrgRoleMemberVM, role: RoleKey, on: boolean) {
      try {
        const path = `${member(target.accountId)}/roles/${role}`;
        if (on) await api.put(path, {});
        else await api.delete(path);
        toast.success(
          on
            ? `${target.displayName} is now ${roleLabel(role).toLowerCase()}`
            : `${roleLabel(role)} role removed from ${target.displayName}`,
        );
        await load();
      } catch (error) {
        toast.error(errorMessage(error, 'Could not change the role.'));
      }
    },
    async setCustomRole(target, customRoleId) {
      try {
        await api.put(`${member(target.accountId)}/custom-role`, { customRoleId });
        toast.success('Staff permissions updated');
        await load();
      } catch (error) {
        toast.error(errorMessage(error, 'Could not change the custom role.'));
      }
    },
    async makePrimaryOwner(target) {
      try {
        await api.put(`${base}/primary-owner`, { accountId: target.accountId });
        toast.success(`${target.displayName} is now the primary owner`);
        await load();
        return true;
      } catch (error) {
        toast.error(errorMessage(error, 'Could not transfer primary ownership.'));
        return false;
      }
    },
  };

  const saveCustomRole: SaveCustomRole = async (input, roleId, options) => {
    try {
      if (roleId) await api.patch(`${base}/custom-roles/${roleId}`, input);
      else await api.post(`${base}/custom-roles`, input);
      toast.success(
        options?.successMessage ?? (roleId ? 'Role saved' : `${input.name} created`),
      );
      await load();
      return true;
    } catch (error) {
      toast.error(errorMessage(error, 'Could not save the role.'));
      return false;
    }
  };

  const builtinActions: BuiltinRoleActions = {
    async save(roleKey, permissions, successMessage) {
      try {
        await api.put(`${base}/builtin-roles/${roleKey}`, { permissions });
        toast.success(successMessage);
        await load();
        return true;
      } catch (error) {
        toast.error(errorMessage(error, 'Could not save the role.'));
        return false;
      }
    },
    async reset(roleKey) {
      try {
        await api.delete(`${base}/builtin-roles/${roleKey}`);
        toast.success(`${roleLabel(roleKey)} is back to its default permissions`);
        await load();
        return true;
      } catch (error) {
        toast.error(errorMessage(error, 'Could not reset the role.'));
        return false;
      }
    },
  };

  async function deleteCustomRole(roleId: string) {
    try {
      await api.delete(`${base}/custom-roles/${roleId}`);
      toast.success('Role deleted');
      await load();
      return true;
    } catch (error) {
      toast.error(errorMessage(error, 'Could not delete the role.'));
      return false;
    }
  }

  if (loadError && !overview) {
    return (
      <div role="alert" className="rounded-xl border bg-card px-6 py-10 text-center">
        <p className="text-sm text-muted-foreground">{loadError}</p>
        <Button variant="outline" size="sm" className="mt-4" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  }

  if (!overview) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading roles…</span>
        <AdminListSkeleton rows={6} columns={3} />
      </div>
    );
  }

  return (
    <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-4">
      <AdminEditorTabList
        label="Roles sections"
        groups={[
          [
            { id: 'members', label: 'Members', icon: Users },
            { id: 'roles', label: 'Roles', icon: KeyRound },
          ],
        ]}
      />
      <TabsContent value="members" className="mt-0">
        <RoleMembersPanel
          overview={overview}
          orgId={orgId}
          showOrganizationGrants={showOrganizationGrants}
          actions={actions}
        />
      </TabsContent>
      <TabsContent value="roles" className="mt-0 flex flex-col gap-8">
        <RolesMatrix
          roles={overview.customRoles}
          builtinRoles={overview.builtinRoles}
          canEditBuiltinRoles={overview.viewer.canEditBuiltinRoles}
          canChangeBilling={overview.viewer.canChangeBilling}
          onSave={saveCustomRole}
          onDelete={deleteCustomRole}
          builtinActions={builtinActions}
        />
      </TabsContent>
    </Tabs>
  );
}
