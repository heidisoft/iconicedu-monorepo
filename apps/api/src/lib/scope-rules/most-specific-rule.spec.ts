import {
  mostSpecificRule,
  ruleMatchesTarget,
  type ScopedRule,
} from './most-specific-rule';

const base = {
  subjectId: null,
  tutorProfileId: null,
  classroomId: null,
  effectiveFrom: '2026-01-01',
};

describe('mostSpecificRule', () => {
  it('orders classroom, tutor in subject, tutor, subject, organization', () => {
    const rules: Array<ScopedRule & { id: string }> = [
      { ...base, id: 'org', scope: 'organization' },
      { ...base, id: 'subject', scope: 'subject', subjectId: 's' },
      { ...base, id: 'tutor', scope: 'tutor', tutorProfileId: 't' },
      {
        ...base,
        id: 'both',
        scope: 'tutor_subject',
        subjectId: 's',
        tutorProfileId: 't',
      },
      { ...base, id: 'class', scope: 'classroom', classroomId: 'c' },
    ];
    const target = { subjectId: 's', tutorProfileId: 't', classroomId: 'c' };
    const order: string[] = [];
    let remaining = rules;
    while (remaining.length) {
      const winner = mostSpecificRule(remaining, target, '2026-06-01');
      if (!winner) break;
      order.push(winner.id);
      remaining = remaining.filter((rule) => rule !== winner);
    }
    expect(order).toEqual(['class', 'both', 'tutor', 'subject', 'org']);
  });

  it('never matches a scope whose id the target lacks', () => {
    expect(ruleMatchesTarget({ ...base, scope: 'subject', subjectId: 's' }, {})).toBe(
      false,
    );
    expect(
      ruleMatchesTarget(
        { ...base, scope: 'tutor', tutorProfileId: null },
        { tutorProfileId: null },
      ),
    ).toBe(false);
  });

  it('skips a cleared rule for the next wider scope', () => {
    const rules = [
      { ...base, id: 'org', scope: 'organization' as const, cleared: false },
      {
        ...base,
        id: 'tutor',
        scope: 'tutor' as const,
        tutorProfileId: 't',
        cleared: true,
      },
    ];
    expect(
      mostSpecificRule(
        rules,
        { tutorProfileId: 't' },
        '2026-06-01',
        (rule) => rule.cleared,
      )?.id,
    ).toBe('org');
  });
});
