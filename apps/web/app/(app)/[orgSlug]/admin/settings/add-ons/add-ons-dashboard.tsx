'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import type {
  OrgAddOnKey,
  OrgAddOnsVM,
  SetOrgAddOnPayload,
} from '@iconicedu/shared-types';
import { Switch } from '@iconicedu/ui-web';

import { AdminFormStatus } from '@iconicedu/web/components/admin/admin-form';
import {
  AdminSettingsCard,
  AdminSettingsRow,
} from '@iconicedu/web/components/admin/admin-settings-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { orgAddOnsApi } from '@iconicedu/web/lib/api/org-add-ons';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/**
 * ADR-040 §8: one switch per add-on. Only an owner switches them; everyone else with
 * the page sees what is on. A change saves at once and refreshes the page, so the
 * menus follow it.
 */
export function AddOnsDashboard({
  orgId,
  initial,
  save,
}: {
  orgId: string;
  initial: OrgAddOnsVM;
  /** Test seam. */
  save?: (addOn: OrgAddOnKey, input: SetOrgAddOnPayload) => Promise<OrgAddOnsVM>;
}) {
  const router = useRouter();
  const [view, setView] = React.useState(initial);
  const [pending, setPending] = React.useState<OrgAddOnKey | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const toggle = async (
    addOn: OrgAddOnKey,
    input: SetOrgAddOnPayload,
    changed: { label: string; on: boolean },
  ) => {
    setError(null);
    setNotice(null);
    setPending(addOn);
    try {
      const next = await (save
        ? save(addOn, input)
        : orgAddOnsApi.set(
            createApiClient(createSupabaseBrowserClient()),
            orgId,
            addOn,
            input,
          ));
      setView(next);
      setNotice(`${changed.label} ${changed.on ? 'switched on' : 'switched off'}.`);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save. Try again.');
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {view.canManage ? null : (
        <p role="note" className="text-sm text-muted-foreground">
          Only an owner can switch add-ons on or off.
        </p>
      )}
      <AdminSettingsCard
        title="Add-ons"
        description="Off until switched on. Their pages, menus and app screens appear only while they are on."
      >
        {view.addOns.map((addOn) => {
          const id = `add-on-${addOn.key}`;
          return (
            <React.Fragment key={addOn.key}>
              <AdminSettingsRow id={id} label={addOn.label} hint={addOn.description}>
                <div className="flex items-center gap-3 sm:justify-end">
                  <span className="text-sm text-muted-foreground">
                    {addOn.enabled ? 'On' : 'Off'}
                  </span>
                  <Switch
                    id={id}
                    checked={addOn.enabled}
                    disabled={!view.canManage || pending !== null}
                    onCheckedChange={(checked) =>
                      void toggle(
                        addOn.key,
                        { enabled: checked },
                        { label: addOn.label, on: checked },
                      )
                    }
                  />
                </div>
              </AdminSettingsRow>
              {addOn.enabled
                ? addOn.options?.map((option) => (
                    <AdminSettingsRow
                      key={option.key}
                      id={`${id}-${option.key}`}
                      label={`${addOn.label}: ${option.label}`}
                      hint={option.description}
                    >
                      <div className="flex items-center gap-3 sm:justify-end">
                        <span className="text-sm text-muted-foreground">
                          {option.enabled ? 'On' : 'Off'}
                        </span>
                        <Switch
                          id={`${id}-${option.key}`}
                          checked={option.enabled}
                          disabled={!view.canManage || pending !== null}
                          onCheckedChange={(checked) =>
                            void toggle(
                              addOn.key,
                              { enabled: true, options: { [option.key]: checked } },
                              { label: `${addOn.label}: ${option.label}`, on: checked },
                            )
                          }
                        />
                      </div>
                    </AdminSettingsRow>
                  ))
                : null}
            </React.Fragment>
          );
        })}
      </AdminSettingsCard>
      <AdminFormStatus error={error} notice={notice} />
    </div>
  );
}
