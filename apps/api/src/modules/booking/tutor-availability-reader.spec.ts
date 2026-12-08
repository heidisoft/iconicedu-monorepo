import { readTutorAvailability } from './tutor-availability-reader';

const scope = { orgId: 'org-a', subjectId: 'math', gradeId: 'grade-6' };

describe('readTutorAvailability', () => {
  it('scopes eligibility and a tutor-code match to the same tenant, subject and grade', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([]);
    await expect(
      readTutorAvailability({ $queryRaw }, { ...scope, tutorProfileId: 'tutor-a' }),
    ).resolves.toEqual({ tutors: [], nextTutorProfileId: null });
    const [query, subjectKey, orgId, subjectId, gradeId, tutorFilter] =
      $queryRaw.mock.calls[0];
    expect(query.join('')).toContain('qualification.org_id = subject.org_id');
    // Qualifications match the catalog's hyphenated machine key, not a lower-cased label.
    expect(subjectKey.strings.join('')).toContain("'[^a-z0-9]+', '-'");
    expect(query.join('')).toContain('grade.org_id = tutor.org_id');
    expect(query.join('')).toContain("'one-one' = any(availability.class_types)");
    expect([orgId, subjectId, gradeId]).toEqual(['org-a', 'math', 'grade-6']);
    expect(tutorFilter.values).toEqual(['tutor-a']);
  });

  it('normalizes valid hours and excludes unusable timezone or availability records', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([
      {
        tutorProfileId: 'tutor-a',
        tutorDisplayName: 'Tutor A',
        timezone: 'America/New_York',
        availability: { Mon: [10, 9, 9, '11', -1, 24, 10.5] },
      },
      { tutorProfileId: 'tutor-b', timezone: 'Invalid/Zone', availability: { Mon: [9] } },
      { tutorProfileId: 'tutor-c', timezone: 'UTC', availability: { Mon: ['9'] } },
    ]);
    const result = await readTutorAvailability({ $queryRaw }, scope);
    expect(result.tutors).toEqual([
      {
        tutorProfileId: 'tutor-a',
        tutorDisplayName: 'Tutor A',
        timezone: 'America/New_York',
        availability: {
          Mon: [9, 10],
          Tue: [],
          Wed: [],
          Thu: [],
          Fri: [],
          Sat: [],
          Sun: [],
        },
      },
    ]);
  });

  it('advances the cursor even when the returned page contains unusable records', async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({
      tutorProfileId: `tutor-${index}`,
      timezone: 'UTC',
      availability: {},
    }));
    const $queryRaw = jest.fn().mockResolvedValue(rows);
    const result = await readTutorAvailability(
      { $queryRaw },
      { ...scope, afterTutorProfileId: 'previous' },
    );
    expect(result).toEqual({ tutors: [], nextTutorProfileId: 'tutor-49' });
    expect($queryRaw.mock.calls[0][6].values).toEqual(['previous']);
  });
});
