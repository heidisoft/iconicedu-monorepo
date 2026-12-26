'use client';

import * as React from 'react';
import type {
  DefaultFamilyLeadResponse,
  StaffCandidateVM,
} from '@iconicedu/shared-types';
import { Button, toast } from '@iconicedu/ui-web';

import {
  AdminField,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { PersonWarning } from '@iconicedu/web/components/admin/dedicated-staff-editor';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/**
 * Who leads families created from now on (ADR-029). Saved as soon as it changes; families
 * already in the list are still assigned by hand.
 */
export function DefaultFamilyLeadSetting({ orgId }: { orgId: string }) {
  const id = React.useId();
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [saved, setSaved] = React.useState<DefaultFamilyLeadResponse | null>(null);
  const [people, setPeople] = React.useState<StaffCandidateVM[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setError(null);
    try {
      const current = await staffAssignmentsApi.defaultLead(api, orgId);
      if (current.canAssign) setPeople(await staffAssignmentsApi.candidates(api, orgId));
      setSaved(current);
    } catch {
      setError('Could not load the lead for new families.');
    }
  }, [api, orgId]);
  React.useEffect(() => void load(), [load]);

  if (!saved) {
    return error ? (
      <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
        {error}
        <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    ) : null;
  }

  const change = async (profileId: string | null) => {
    setSaving(true);
    setError(null);
    try {
      setSaved(await staffAssignmentsApi.setDefaultLead(api, { orgId, profileId }));
      toast.success('The lead for new families is saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const { lead, canAssign } = saved;
  const candidate = people.find((person) => person.profileId === lead?.profileId);
  return (
    <div className="max-w-xl rounded-xl border bg-card p-4">
      <AdminField
        id={id}
        label="Lead for new families"
        description="Leads each family created from now on. With Nobody, a family on the team for new families gets a lead from that team. Families that already exist don’t change."
      >
        {canAssign ? (
          <AdminNativeSelect
            id={id}
            value={lead?.profileId ?? ''}
            disabled={saving}
            onChange={(event) => void change(event.target.value || null)}
          >
            <option value="">Nobody: choose for each family</option>
            {lead && !candidate ? (
              <option value={lead.profileId}>{lead.displayName}</option>
            ) : null}
            {people.map((person) => (
              <option key={person.profileId} value={person.profileId}>
                {person.displayName}
              </option>
            ))}
          </AdminNativeSelect>
        ) : (
          <p id={id} className="text-sm">
            {lead?.displayName ?? 'Nobody'}
          </p>
        )}
        {lead && (candidate || !lead.active) ? (
          <PersonWarning
            person={{ ...lead, permissions: candidate?.permissions ?? [] }}
            kind="family"
          />
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </AdminField>
    </div>
  );
}
