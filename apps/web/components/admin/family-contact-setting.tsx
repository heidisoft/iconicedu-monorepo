'use client';

import * as React from 'react';
import {
  FAMILY_CONTACT_RULES,
  type FamilyContactRule,
  type StaffAssignmentTarget,
} from '@iconicedu/shared-types';
import { toast } from '@iconicedu/ui-web';

import {
  AdminField,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

export const FAMILY_CONTACT_LABELS: Record<FamilyContactRule, string> = {
  hidden: 'Nothing',
  support: 'Their contact, with messages through support',
  direct: 'Their contact, with direct messages',
};

/**
 * What families see of the lead of one family or classroom, or the organization's choice
 * (ADR-029). Saved as soon as it changes, apart from who is assigned.
 */
export function FamilyContactSetting({
  orgId,
  target,
  initial,
  organizationRule,
  canChange,
}: {
  orgId: string;
  target: StaffAssignmentTarget;
  initial: FamilyContactRule | null;
  organizationRule: FamilyContactRule;
  canChange: boolean;
}) {
  const id = React.useId();
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [rule, setRule] = React.useState(initial);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inherited = `Same as the organization: ${FAMILY_CONTACT_LABELS[organizationRule]}`;

  const change = async (next: FamilyContactRule | null) => {
    const before = rule;
    setRule(next);
    setSaving(true);
    setError(null);
    try {
      await staffAssignmentsApi.setContactRule(api, { orgId, ...target, rule: next });
      toast.success('What families see is saved.');
    } catch (cause) {
      setRule(before);
      setError(cause instanceof Error ? cause.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border-t pt-4">
      <AdminField
        id={id}
        label={target.familyId ? 'What this family sees' : 'What these families see'}
        description={
          target.familyId
            ? 'If one of their classrooms has its own choice too, the stricter one applies to that classroom’s lead.'
            : 'If a family has its own choice too, the stricter one applies.'
        }
      >
        {canChange ? (
          <AdminNativeSelect
            id={id}
            value={rule ?? ''}
            disabled={saving}
            onChange={(event) =>
              void change((event.target.value || null) as FamilyContactRule | null)
            }
          >
            <option value="">{inherited}</option>
            {FAMILY_CONTACT_RULES.map((option) => (
              <option key={option} value={option}>
                {FAMILY_CONTACT_LABELS[option]}
              </option>
            ))}
          </AdminNativeSelect>
        ) : (
          <p id={id} className="text-sm">
            {rule ? FAMILY_CONTACT_LABELS[rule] : inherited}
          </p>
        )}
        {(rule ?? organizationRule) === 'direct' ? (
          <p className="text-xs text-muted-foreground">
            Direct messages have no status, and nobody else sees one that is waiting.
            While the lead is away, new messages from the contact card go to support.
          </p>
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
