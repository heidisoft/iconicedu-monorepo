'use client';

import * as React from 'react';
import {
  TUTOR_OPTIONS,
  TUTOR_OPTION_KEYS,
  describeTutorOptionSource,
  inheritedTutorOption,
  tutorOptionRuleAt,
  type TutorOptionKey,
  type TutorOptionRuleVM,
  type TutorOptionSource,
  type TutorOptionSubjectVM,
} from '@iconicedu/shared-types';
import { Badge } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

import { AdminNativeSelect } from '@iconicedu/web/components/admin/admin-form';
import { AdminEditorCard } from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  onOff,
  useTutorOptionRules,
  type TutorOptionChoice,
  type TutorOptionsGridRow,
} from '@iconicedu/web/components/admin/tutor-options-grid';

/** What a "same as" choice follows, in words. */
function widerName(
  source: TutorOptionSource,
  subjectName: (subjectId: string) => string | undefined,
): string {
  if (source.kind === 'default') return 'the standard setting';
  switch (source.scope) {
    case 'organization':
      return 'the academy';
    case 'subject':
      return (source.subjectId && subjectName(source.subjectId)) || 'the subject';
    case 'tutor':
      return 'all their subjects';
    case 'tutor_subject':
      return 'this subject';
  }
}

/**
 * One tutor's self-service (ADR-032), one card per option (ADR-040 §4): what it lets the
 * tutor do, then for all their subjects and, where the option is set by subject, each
 * subject: what applies now, where that comes from, and a choice to change it. Each
 * choice is saved at once.
 */
export function TutorOptionCards({
  orgId,
  tutorProfileId,
  subjects,
  initialRules,
  canEdit,
  extra,
}: {
  orgId: string;
  tutorProfileId: string;
  subjects: TutorOptionSubjectVM[];
  initialRules: TutorOptionRuleVM[];
  canEdit: boolean;
  /** More inside one option's card, such as the tutor's invitation link. */
  extra?: Partial<Record<TutorOptionKey, React.ReactNode>>;
}) {
  const { rules, saving, error, change, subjectName } = useTutorOptionRules({
    orgId,
    subjects,
    initialRules,
  });
  const allSubjects: TutorOptionsGridRow = {
    key: 'tutor',
    label: 'All their subjects',
    scope: 'tutor',
    tutorProfileId,
  };
  const bySubject: TutorOptionsGridRow[] = subjects.map((subject) => ({
    key: `tutor-subject:${subject.id}`,
    label: subject.name,
    scope: 'tutor_subject',
    subjectId: subject.id,
    tutorProfileId,
  }));

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {TUTOR_OPTION_KEYS.map((option) => {
        const rows = TUTOR_OPTIONS[option].bySubject
          ? [allSubjects, ...bySubject]
          : [allSubjects];
        return (
          <AdminEditorCard
            key={option}
            title={TUTOR_OPTIONS[option].label}
            description={TUTOR_OPTIONS[option].description}
          >
            <ul className="divide-y">
              {rows.map((row) => {
                const ids = { subjectId: row.subjectId, tutorProfileId };
                const own = tutorOptionRuleAt(rules, option, row.scope, ids);
                const inherited = inheritedTutorOption(rules, option, row.scope, ids);
                const enabled = own ? own.enabled : inherited.enabled;
                const source = own
                  ? describeTutorOptionSource(
                      {
                        kind: 'rule',
                        scope: row.scope,
                        subjectId: row.subjectId ?? null,
                      },
                      subjectName,
                    )
                  : describeTutorOptionSource(inherited.source, subjectName);
                const label = `${TUTOR_OPTIONS[option].label} for ${row.label}`;
                return (
                  <li
                    key={row.key}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{row.label}</p>
                      <p className="text-xs text-muted-foreground">{source}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge
                        variant="outline"
                        aria-label={`${label}: ${onOff(enabled)}`}
                        className={cn(
                          'shrink-0',
                          enabled && 'border-success/30 bg-success/10 text-success',
                        )}
                      >
                        {onOff(enabled)}
                      </Badge>
                      {canEdit ? (
                        <AdminNativeSelect
                          aria-label={label}
                          className="w-48"
                          value={own ? (own.enabled ? 'on' : 'off') : ''}
                          disabled={saving === `${row.key}:${option}`}
                          onChange={(event) =>
                            void change(
                              row,
                              option,
                              event.target.value as TutorOptionChoice,
                            )
                          }
                        >
                          <option value="">
                            {`Same as ${widerName(inherited.source, subjectName)} (${onOff(inherited.enabled)})`}
                          </option>
                          <option value="on">On for this tutor</option>
                          <option value="off">Off for this tutor</option>
                        </AdminNativeSelect>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
            {extra?.[option]}
          </AdminEditorCard>
        );
      })}
    </div>
  );
}
