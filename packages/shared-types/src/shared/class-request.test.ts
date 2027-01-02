import { describe, expect, it } from 'vitest';
import { classRequestSubjectFields } from './class-request';

describe('classRequestSubjectFields', () => {
  it('sends a standard subject by its standard name', () => {
    expect(classRequestSubjectFields(' math ')).toEqual({
      subjects: ['Math'],
      otherSubject: null,
    });
  });

  it('sends any other subject as Other with its name', () => {
    expect(classRequestSubjectFields('History')).toEqual({
      subjects: ['Other'],
      otherSubject: 'History',
    });
  });
});
