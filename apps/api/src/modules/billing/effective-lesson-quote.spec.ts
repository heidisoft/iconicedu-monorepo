import { buildEffectiveLessonQuote } from './effective-lesson-quote';

const quotedAt = new Date('2026-12-05T12:00:00Z');
const input = {
  lessonDate: '2026-12-12',
  quotedAt,
  baseMinutes: 60,
  lessonMinutes: 60,
  curriculum: {
    subjectRates: [
      { id: 'future', effectiveFrom: '2027-01-01', value: 6000 },
      { id: 'subject', effectiveFrom: '2026-12-01', value: 4000 },
    ],
    tutorRates: [
      { id: 'pending', effectiveFrom: '2026-12-12', value: 9000, approvedAt: null },
      {
        id: 'approved-later',
        effectiveFrom: '2026-12-11',
        value: 8000,
        approvedAt: new Date('2026-12-06T00:00:00Z'),
      },
      { id: 'approved', effectiveFrom: '2026-12-10', value: 4500, approvedAt: quotedAt },
    ],
    classroomRates: [],
    organizationMargins: [
      {
        id: 'margin',
        effectiveFrom: '2026-12-01',
        value: { kind: 'fixed' as const, minorUnits: 500 },
      },
    ],
    subjectMargins: [],
    classroomMargins: [],
  },
};

describe('buildEffectiveLessonQuote', () => {
  it('uses approved settings applicable to the occurrence date', () => {
    expect(buildEffectiveLessonQuote(input)?.snapshot).toMatchObject({
      tutorRateSettingId: 'approved',
      marginSettingId: 'margin',
      familySubtotalMinor: 5000,
    });
  });

  it('uses a rate beginning on the occurrence date', () => {
    expect(
      buildEffectiveLessonQuote({
        ...input,
        lessonDate: '2027-01-01',
        curriculum: { ...input.curriculum, tutorRates: [] },
      })?.snapshot,
    ).toMatchObject({ tutorRateSettingId: 'future', familySubtotalMinor: 6500 });
  });

  it('returns no quote if the effective baseline is missing', () => {
    expect(buildEffectiveLessonQuote({ ...input, lessonDate: '2026-11-30' })).toBeNull();
  });

  it('changes the version when the winning setting changes at the same price', () => {
    const previous = buildEffectiveLessonQuote(input);
    expect(
      buildEffectiveLessonQuote({ ...input, quotedAt: new Date('2026-12-05T13:00:00Z') }),
    ).toEqual(previous);
    const updated = buildEffectiveLessonQuote({
      ...input,
      curriculum: {
        ...input.curriculum,
        classroomRates: [
          { id: 'override', effectiveFrom: input.lessonDate, value: 4500 },
        ],
      },
    });
    expect(updated?.snapshot.familySubtotalMinor).toBe(
      previous?.snapshot.familySubtotalMinor,
    );
    expect(updated?.version).not.toBe(previous?.version);
  });
});
