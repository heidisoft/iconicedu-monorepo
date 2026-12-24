/**
 * Settings that staff set for the whole academy and override for narrower scopes
 * (ADR-023 automatic offers, ADR-032 tutor options). For one target on one date, the
 * most specific scope with a rule in effect wins; within a scope, the latest rule in
 * effect is the one that counts.
 */

export type RuleScope =
  | 'classroom'
  | 'tutor_subject'
  | 'tutor'
  | 'subject'
  | 'organization';

/** Most specific first. */
export const RULE_SCOPE_ORDER: readonly RuleScope[] = [
  'classroom',
  'tutor_subject',
  'tutor',
  'subject',
  'organization',
];

export interface ScopedRule {
  scope: RuleScope;
  subjectId: string | null;
  tutorProfileId: string | null;
  classroomId?: string | null;
  /** A date (YYYY-MM-DD) or an ISO time; one kind per table, so they compare as text. */
  effectiveFrom: string;
}

/** What a rule may apply to. A missing id never matches a scope that needs it. */
export interface RuleTarget {
  subjectId?: string | null;
  tutorProfileId?: string | null;
  classroomId?: string | null;
}

export function ruleMatchesTarget(rule: ScopedRule, target: RuleTarget) {
  switch (rule.scope) {
    case 'organization':
      return true;
    case 'subject':
      return !!target.subjectId && rule.subjectId === target.subjectId;
    case 'tutor':
      return !!target.tutorProfileId && rule.tutorProfileId === target.tutorProfileId;
    case 'tutor_subject':
      return (
        !!target.tutorProfileId &&
        !!target.subjectId &&
        rule.tutorProfileId === target.tutorProfileId &&
        rule.subjectId === target.subjectId
      );
    case 'classroom':
      return !!target.classroomId && rule.classroomId === target.classroomId;
  }
}

/** The latest rule in effect on `at`, or null. */
export function latestRuleOn<R extends { effectiveFrom: string }>(
  rules: readonly R[],
  at: string,
): R | null {
  let selected: R | null = null;
  for (const rule of rules) {
    if (
      rule.effectiveFrom <= at &&
      (!selected || rule.effectiveFrom > selected.effectiveFrom)
    )
      selected = rule;
  }
  return selected;
}

/**
 * The rule that governs `target` on `at`: the most specific scope whose latest rule in
 * effect isn't `cleared`. A cleared rule hands the decision to the next wider scope.
 * Null when no scope decides.
 */
export function mostSpecificRule<R extends ScopedRule>(
  rules: readonly R[],
  target: RuleTarget,
  at: string,
  cleared: (rule: R) => boolean = () => false,
): R | null {
  for (const scope of RULE_SCOPE_ORDER) {
    const rule = latestRuleOn(
      rules.filter(
        (candidate) => candidate.scope === scope && ruleMatchesTarget(candidate, target),
      ),
      at,
    );
    if (rule && !cleared(rule)) return rule;
  }
  return null;
}
