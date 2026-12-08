/**
 * The welcome message a booked classroom starts with, so the family lands in a
 * class that explains itself. Posted once by provisioning under a stable id,
 * as the tutor (a message needs a sender), and says that it was automatic.
 */
export function classroomWelcomeText(input: {
  kind: 'recurring' | 'trial';
  subject: string;
  tutorName: string | null;
  learnerName: string | null;
}) {
  const tutor = input.tutorName ?? 'your tutor';
  const learner = input.learnerName ?? 'your learner';
  const opening =
    input.kind === 'trial'
      ? `Welcome to ${learner}'s ${input.subject} trial lesson with ${tutor}!`
      : `Welcome to ${learner}'s ${input.subject} class with ${tutor}!`;
  const rhythm =
    input.kind === 'trial'
      ? 'The lesson is on the Schedule.'
      : 'Lessons repeat every week at the booked time and are on the Schedule.';
  return [
    `👋 ${opening}`,
    `${rhythm} A Join button appears here shortly before each lesson starts.`,
    'Use this chat to say hello, share homework or ask a question.',
    '(Sent automatically when the class was booked.)',
  ].join('\n\n');
}
