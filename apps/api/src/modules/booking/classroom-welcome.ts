/**
 * The welcome message a booked classroom starts with, so the family lands in a
 * class that explains itself. Posted once by provisioning under a stable id,
 * as the tutor (a message needs a sender), and says that it was automatic.
 */
export function classroomWelcomeText(input: {
  subject: string;
  tutorName: string | null;
  learnerName: string | null;
}) {
  const tutor = input.tutorName ?? 'your tutor';
  const learner = input.learnerName ?? 'your learner';
  return [
    `👋 Welcome to ${learner}'s ${input.subject} class with ${tutor}!`,
    `Lessons repeat every week at the booked time and are on the Schedule. A Join button appears here shortly before each lesson starts.`,
    'Use this chat to say hello, share homework or ask a question.',
    '(Sent automatically when the class was booked.)',
  ].join('\n\n');
}
