import { classroomWelcomeText } from './classroom-welcome';

describe('classroomWelcomeText', () => {
  it('welcomes a weekly class by learner, subject and tutor', () => {
    const text = classroomWelcomeText({
      kind: 'recurring',
      subject: 'Maths',
      tutorName: 'Sam',
      learnerName: 'Ana',
    });
    expect(text).toContain("Welcome to Ana's Maths class with Sam!");
    expect(text).toContain('repeat every week');
    expect(text).toContain('Sent automatically');
  });

  it('words a trial as one lesson and copes without names', () => {
    const text = classroomWelcomeText({
      kind: 'trial',
      subject: 'Science',
      tutorName: null,
      learnerName: null,
    });
    expect(text).toContain(
      "Welcome to your learner's Science trial lesson with your tutor!",
    );
    expect(text).not.toContain('every week');
  });
});
