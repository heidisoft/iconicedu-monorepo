'use client';

import * as React from 'react';
import type { OfferClassesSettings } from '@iconicedu/shared-types';

import {
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminSaveBar,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { tutorOptionsApi } from '@iconicedu/web/lib/api/tutor-options';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/**
 * ADR-032 §7: whether staff approve new class offers before the family is asked. Saved
 * on the academy's own rule without changing whether the option is on.
 */
export function OfferClassesSettingsForm({
  orgId,
  initial,
  canEdit,
  save,
}: {
  orgId: string;
  initial: OfferClassesSettings;
  canEdit: boolean;
  /** Test seam. */
  save?: (settings: OfferClassesSettings) => Promise<unknown>;
}) {
  const [saved, setSaved] = React.useState(initial);
  const [staffApproval, setStaffApproval] = React.useState(initial.staffApproval);
  const dirty = staffApproval !== saved.staffApproval;
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const settings: OfferClassesSettings = { ...saved, staffApproval };
    setPending(true);
    try {
      await (save
        ? save(settings)
        : tutorOptionsApi.setRule(createApiClient(createSupabaseBrowserClient()), {
            orgId,
            option: 'offer_classes',
            scope: 'organization',
            settings: { ...settings },
          }));
      setSaved(settings);
      setNotice('Saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save. Try again.');
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <AdminToggleField
        id="offer-classes-staff-approval"
        label="Staff approve each new class offer first"
        description="Billing staff see it before the family does."
      >
        <AdminNativeCheckbox
          id="offer-classes-staff-approval"
          checked={staffApproval}
          disabled={!canEdit}
          onChange={(event) => {
            setStaffApproval(event.target.checked);
            setNotice(null);
          }}
        />
      </AdminToggleField>
      {canEdit ? (
        <AdminSaveBar
          dirty={dirty}
          pending={pending}
          error={error}
          notice={notice}
          onDiscard={() => {
            setStaffApproval(saved.staffApproval);
            setError(null);
          }}
        />
      ) : (
        <AdminFormStatus error={error} notice={notice} />
      )}
    </form>
  );
}
