import { requestableSubjectsOf } from './booking-slots.service';

describe('requestableSubjectsOf (class requests from booking)', () => {
  const catalog = [
    { subjectId: 'math', name: 'Math' },
    { subjectId: 'history', name: 'History' },
    { subjectId: 'art', name: 'Art' },
  ];

  it('offers every catalog subject that cannot be booked, in catalog order', () => {
    expect(requestableSubjectsOf(catalog, [{ subjectId: 'math' }])).toEqual([
      { subjectId: 'history', name: 'History' },
      { subjectId: 'art', name: 'Art' },
    ]);
  });

  it('offers none when every subject has a tutor', () => {
    expect(
      requestableSubjectsOf(catalog, [
        { subjectId: 'math' },
        { subjectId: 'history' },
        { subjectId: 'art' },
      ]),
    ).toEqual([]);
  });
});
