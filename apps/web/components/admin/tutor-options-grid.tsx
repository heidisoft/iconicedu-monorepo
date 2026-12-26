'use client';

import * as React from 'react';
import {
  TUTOR_OPTIONS,
  TUTOR_OPTION_KEYS,
  tutorOptionTakesScope,
  describeTutorOptionSource,
  inheritedTutorOption,
  tutorOptionRuleAt,
  type TutorOptionKey,
  type TutorOptionRuleVM,
  type TutorOptionScope,
  type TutorOptionSubjectVM,
} from '@iconicedu/shared-types';
import { toast } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import { AdminNativeSelect } from '@iconicedu/web/components/admin/admin-form';
import { ADMIN_TABLE_CLASS } from '@iconicedu/web/components/admin/admin-table';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { tutorOptionsApi } from '@iconicedu/web/lib/api/tutor-options';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

export type TutorOptionsGridRow = {
  key: string;
  label: string;
  scope: TutorOptionScope;
  subjectId?: string | null;
  tutorProfileId?: string | null;
};

export const onOff = (enabled: boolean) => (enabled ? 'On' : 'Off');

export type TutorOptionChoice = 'on' | 'off' | '';

/**
 * The rules shown and how one changes (ADR-032): set on, off, or back to the same as the
 * wider setting. Saved at once; a failure puts the rule back and says why.
 */
export function useTutorOptionRules({
  orgId,
  subjects,
  initialRules,
}: {
  orgId: string;
  subjects: TutorOptionSubjectVM[];
  initialRules: TutorOptionRuleVM[];
}) {
  const api = React.useMemo(() => createApiClient(createSupabaseBrowserClient()), []);
  const [rules, setRules] = React.useState(initialRules);
  const [saving, setSaving] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const subjectName = React.useCallback(
    (id: string) => subjects.find((subject) => subject.id === id)?.name,
    [subjects],
  );

  const change = async (
    row: TutorOptionsGridRow,
    option: TutorOptionKey,
    choice: TutorOptionChoice,
  ) => {
    const cell = `${row.key}:${option}`;
    const ids = {
      subjectId: row.subjectId ?? null,
      tutorProfileId: row.tutorProfileId ?? null,
    };
    const enabled = choice === '' ? null : choice === 'on';
    const before = rules;
    const own = tutorOptionRuleAt(rules, option, row.scope, ids);
    const others = rules.filter((rule) => rule !== own);
    setRules(
      enabled === null
        ? others
        : [
            ...others,
            {
              id: `pending-${cell}`,
              option,
              scope: row.scope,
              ...ids,
              enabled,
              // The switch keeps the scope's settings (extra lessons, ADR-032 §3).
              settings: own?.settings ?? {},
              effectiveFrom: new Date().toISOString(),
            },
          ],
    );
    setSaving(cell);
    setError(null);
    try {
      await tutorOptionsApi.setRule(api, {
        orgId,
        option,
        scope: row.scope,
        ...ids,
        enabled,
      });
      toast.success(`${TUTOR_OPTIONS[option].label}: saved for ${row.label}.`);
    } catch (cause) {
      setRules(before);
      setError(cause instanceof Error ? cause.message : 'Could not save. Try again.');
    } finally {
      setSaving(null);
    }
  };

  return { rules, saving, error, change, subjectName };
}

/**
 * One row per scope, one column per option (ADR-032). Each cell is on, off, or the
 * same as the wider setting, which it names. Saved as soon as it changes.
 */
export function TutorOptionsGrid({
  orgId,
  rows,
  subjects,
  initialRules,
  canEdit,
  caption,
}: {
  orgId: string;
  rows: TutorOptionsGridRow[];
  subjects: TutorOptionSubjectVM[];
  initialRules: TutorOptionRuleVM[];
  canEdit: boolean;
  caption: string;
}) {
  const { rules, saving, error, change, subjectName } = useTutorOptionRules({
    orgId,
    subjects,
    initialRules,
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto">
        <table className={cn(ADMIN_TABLE_CLASS, 'text-sm')}>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <th scope="col" className="pr-4 text-left">
                Applies to
              </th>
              {TUTOR_OPTION_KEYS.map((option) => (
                <th key={option} scope="col" className="pr-4 text-left">
                  {TUTOR_OPTIONS[option].label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const ids = {
                subjectId: row.subjectId,
                tutorProfileId: row.tutorProfileId,
              };
              return (
                <tr key={row.key}>
                  <th scope="row" className="pr-4 text-left font-medium">
                    {row.label}
                  </th>
                  {TUTOR_OPTION_KEYS.map((option) => {
                    const own = tutorOptionRuleAt(rules, option, row.scope, ids);
                    const inherited = inheritedTutorOption(rules, option, row.scope, ids);
                    const inheritedText = `${onOff(inherited.enabled)} · ${describeTutorOptionSource(inherited.source, subjectName)}`;
                    const cell = `${row.key}:${option}`;
                    const label = `${TUTOR_OPTIONS[option].label} for ${row.label}`;
                    if (!tutorOptionTakesScope(option, row.scope))
                      return (
                        <td key={option} className="pr-4 text-muted-foreground">
                          <span aria-label={`${label}: set for the academy or the tutor`}>
                            —
                          </span>
                        </td>
                      );
                    return (
                      <td key={option} className="pr-4">
                        {canEdit ? (
                          <AdminNativeSelect
                            aria-label={label}
                            value={own ? (own.enabled ? 'on' : 'off') : ''}
                            disabled={saving === cell}
                            onChange={(event) =>
                              void change(
                                row,
                                option,
                                event.target.value as TutorOptionChoice,
                              )
                            }
                          >
                            <option value="">{inheritedText}</option>
                            <option value="on">On</option>
                            <option value="off">Off</option>
                          </AdminNativeSelect>
                        ) : (
                          <span aria-label={label}>
                            {own ? onOff(own.enabled) : inheritedText}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
