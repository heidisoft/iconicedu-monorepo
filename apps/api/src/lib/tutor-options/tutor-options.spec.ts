import { ForbiddenException } from '@nestjs/common';
import {
  requireTutorOption,
  resolveTutorOption,
  rulesInEffect,
  type TutorOptionRow,
} from './tutor-options';

const NOW = new Date('2026-12-24T12:00:00.000Z');
let n = 0;
function rule(partial: Partial<TutorOptionRow>): TutorOptionRow {
  n += 1;
  return {
    id: `r${n}`,
    option: 'move_lessons',
    scope: 'organization',
    subjectId: null,
    tutorProfileId: null,
    enabled: false,
    effectiveFrom: '2026-12-01T00:00:00.000Z',
    ...partial,
  };
}
const maths = { tutorProfileId: 't1', subjectId: 'maths' };

describe('resolveTutorOption', () => {
  it('keeps the standard setting with no rules', () => {
    expect(resolveTutorOption([], 'move_lessons', maths, NOW)).toEqual({
      option: 'move_lessons',
      enabled: true,
      source: { kind: 'default' },
    });
  });

  it('lets the narrowest scope win, and an off rule beat a wider on', () => {
    const rows = [
      rule({ scope: 'organization', enabled: true }),
      rule({ scope: 'subject', subjectId: 'maths', enabled: false }),
      rule({ scope: 'tutor', tutorProfileId: 't1', enabled: true }),
    ];
    // Tutor beats subject.
    expect(resolveTutorOption(rows, 'move_lessons', maths, NOW).enabled).toBe(true);
    const narrower = [
      ...rows,
      rule({
        scope: 'tutor_subject',
        tutorProfileId: 't1',
        subjectId: 'maths',
        enabled: false,
      }),
    ];
    expect(resolveTutorOption(narrower, 'move_lessons', maths, NOW)).toMatchObject({
      enabled: false,
      source: { kind: 'rule', scope: 'tutor_subject', subjectId: 'maths' },
    });
    // Another subject only sees the tutor rule.
    expect(
      resolveTutorOption(
        narrower,
        'move_lessons',
        { tutorProfileId: 't1', subjectId: 'art' },
        NOW,
      ).enabled,
    ).toBe(true);
  });

  it('hands a cleared scope to the next wider one', () => {
    const rows = [
      rule({ scope: 'organization', enabled: false }),
      rule({
        scope: 'tutor',
        tutorProfileId: 't1',
        enabled: true,
        effectiveFrom: '2026-12-02T00:00:00.000Z',
      }),
      rule({
        scope: 'tutor',
        tutorProfileId: 't1',
        enabled: null,
        effectiveFrom: '2026-12-03T00:00:00.000Z',
      }),
    ];
    expect(resolveTutorOption(rows, 'move_lessons', maths, NOW)).toMatchObject({
      enabled: false,
      source: { kind: 'rule', scope: 'organization' },
    });
  });

  it('ignores rules for other tutors, other options and the future', () => {
    const rows = [
      rule({ scope: 'tutor', tutorProfileId: 't2', enabled: false }),
      rule({ option: 'cancel_lessons', enabled: false }),
      rule({ enabled: false, effectiveFrom: '2027-01-01T00:00:00.000Z' }),
    ];
    expect(resolveTutorOption(rows, 'move_lessons', maths, NOW).enabled).toBe(true);
  });

  it('matches no subject rule when the choice has no subject', () => {
    const rows = [rule({ scope: 'subject', subjectId: 'maths', enabled: false })];
    expect(
      resolveTutorOption(
        rows,
        'move_lessons',
        { tutorProfileId: 't1', subjectId: null },
        NOW,
      ).enabled,
    ).toBe(true);
  });
});

describe('rulesInEffect', () => {
  it('keeps the latest rule at each scope and drops cleared ones', () => {
    const rows = [
      rule({ id: 'old', scope: 'subject', subjectId: 'maths', enabled: true }),
      rule({
        id: 'new',
        scope: 'subject',
        subjectId: 'maths',
        enabled: false,
        effectiveFrom: '2026-12-05T00:00:00.000Z',
      }),
      rule({ id: 'gone', scope: 'tutor', tutorProfileId: 't1', enabled: true }),
      rule({
        id: 'gone-2',
        scope: 'tutor',
        tutorProfileId: 't1',
        enabled: null,
        effectiveFrom: '2026-12-06T00:00:00.000Z',
      }),
    ];
    expect(rulesInEffect(rows, NOW).map(({ id }) => id)).toEqual(['new']);
  });
});

describe('requireTutorOption', () => {
  it('refuses when the option is off, and allows it otherwise', async () => {
    const off = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: 'x',
          option: 'cancel_lessons',
          scope: 'organization',
          subjectId: null,
          tutorProfileId: null,
          enabled: false,
          effectiveFrom: new Date('2026-12-01T00:00:00Z'),
        },
      ]),
    };
    await expect(
      requireTutorOption(off as never, 'org', maths, 'cancel_lessons', NOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      requireTutorOption(off as never, 'org', maths, 'move_lessons', NOW),
    ).resolves.toBeUndefined();
  });

  it('skips rows for options not in use yet', async () => {
    const db = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: 'x',
          option: 'extra_lessons',
          scope: 'organization',
          subjectId: null,
          tutorProfileId: null,
          enabled: false,
          effectiveFrom: new Date('2026-12-01T00:00:00Z'),
        },
      ]),
    };
    await expect(
      requireTutorOption(db as never, 'org', maths, 'move_lessons', NOW),
    ).resolves.toBeUndefined();
  });
});
