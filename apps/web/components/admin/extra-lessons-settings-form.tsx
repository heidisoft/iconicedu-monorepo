'use client';

import * as React from 'react';
import {
  EXTRA_LESSONS_BOUNDS,
  parseExtraLessonsSettings,
  type ExtraLessonsSettings,
} from '@iconicedu/shared-types';
import { Input } from '@iconicedu/ui-web';

import {
  AdminField,
  AdminFieldGroup,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminSaveBar,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { tutorOptionsApi } from '@iconicedu/web/lib/api/tutor-options';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/**
 * ADR-032 §3: how tutor-proposed extra lessons work across the academy. Saved on the
 * academy's own rule without changing whether the option is on.
 */
export function ExtraLessonsSettingsForm({
  orgId,
  initial,
  canEdit,
  save,
}: {
  orgId: string;
  initial: ExtraLessonsSettings;
  canEdit: boolean;
  /** Test seam. */
  save?: (settings: ExtraLessonsSettings) => Promise<unknown>;
}) {
  const [saved, setSaved] = React.useState(initial);
  const [weeklyLimit, setWeeklyLimit] = React.useState(String(initial.weeklyLimit));
  const [lookAheadDays, setLookAheadDays] = React.useState(String(initial.lookAheadDays));
  const [staffApproval, setStaffApproval] = React.useState(initial.staffApproval);
  const [payAfterUpfront, setPayAfterUpfront] = React.useState(initial.payAfterUpfront);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const dirty =
    weeklyLimit !== String(saved.weeklyLimit) ||
    lookAheadDays !== String(saved.lookAheadDays) ||
    staffApproval !== saved.staffApproval ||
    payAfterUpfront !== saved.payAfterUpfront;
  const discard = () => {
    setWeeklyLimit(String(saved.weeklyLimit));
    setLookAheadDays(String(saved.lookAheadDays));
    setStaffApproval(saved.staffApproval);
    setPayAfterUpfront(saved.payAfterUpfront);
    setError(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const parsed = parseExtraLessonsSettings({
      weeklyLimit: Number(weeklyLimit),
      lookAheadDays: Number(lookAheadDays),
      staffApproval,
      payAfterUpfront,
    });
    if (parsed.error) return setError(parsed.error);
    const settings: ExtraLessonsSettings = { ...saved, ...parsed.settings };
    setPending(true);
    try {
      await (save
        ? save(settings)
        : tutorOptionsApi.setRule(createApiClient(createSupabaseBrowserClient()), {
            orgId,
            option: 'extra_lessons',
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
      onChange={() => setNotice(null)}
      className="flex flex-col gap-4"
    >
      <AdminFieldGroup columns={2}>
        <AdminField
          id="extra-weekly-limit"
          label="Extra lessons a week, per learner"
          description={`Proposed and booked together, ${EXTRA_LESSONS_BOUNDS.weeklyLimit.min} to ${EXTRA_LESSONS_BOUNDS.weeklyLimit.max}.`}
        >
          <Input
            id="extra-weekly-limit"
            type="number"
            inputMode="numeric"
            min={EXTRA_LESSONS_BOUNDS.weeklyLimit.min}
            max={EXTRA_LESSONS_BOUNDS.weeklyLimit.max}
            value={weeklyLimit}
            disabled={!canEdit}
            onChange={(event) => setWeeklyLimit(event.target.value)}
          />
        </AdminField>
        <AdminField
          id="extra-look-ahead"
          label="How far ahead, in days"
          description={`${EXTRA_LESSONS_BOUNDS.lookAheadDays.min} to ${EXTRA_LESSONS_BOUNDS.lookAheadDays.max} days from today.`}
        >
          <Input
            id="extra-look-ahead"
            type="number"
            inputMode="numeric"
            min={EXTRA_LESSONS_BOUNDS.lookAheadDays.min}
            max={EXTRA_LESSONS_BOUNDS.lookAheadDays.max}
            value={lookAheadDays}
            disabled={!canEdit}
            onChange={(event) => setLookAheadDays(event.target.value)}
          />
        </AdminField>
      </AdminFieldGroup>
      <AdminToggleField
        id="extra-staff-approval"
        label="Staff approve each proposal first"
        description="Billing staff see it before the family does."
      >
        <AdminNativeCheckbox
          id="extra-staff-approval"
          checked={staffApproval}
          disabled={!canEdit}
          onChange={(event) => setStaffApproval(event.target.checked)}
        />
      </AdminToggleField>
      <AdminToggleField
        id="extra-pay-upfront"
        label="Pay-after families pay when they accept"
        description="Off: the lessons go on the month’s bill, like their other lessons."
      >
        <AdminNativeCheckbox
          id="extra-pay-upfront"
          checked={payAfterUpfront}
          disabled={!canEdit}
          onChange={(event) => setPayAfterUpfront(event.target.checked)}
        />
      </AdminToggleField>
      {canEdit ? (
        <AdminSaveBar
          dirty={dirty}
          pending={pending}
          error={error}
          notice={notice}
          onDiscard={discard}
        />
      ) : (
        <AdminFormStatus error={error} notice={notice} />
      )}
    </form>
  );
}
