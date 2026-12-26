import { OTHER_SUBJECT_OPTION, STANDARD_SUBJECT_OPTIONS } from './subjects';

export const CLASS_REQUEST_INTENT_OPTIONS = [
  {
    value: 'trial-class',
    label: 'Free trial class',
    description: 'Check tutor fit, teaching style, and schedule before regular classes.',
  },
  {
    value: 'learning-match-call',
    label: 'Free consultation / learning match call',
    description: 'Talk through curriculum, schedule, goals, and learner needs first.',
  },
  {
    value: 'urgent-homework-help',
    label: 'Urgent homework help',
    description: 'Share the assignment topic, deadline, and preferred availability.',
  },
  {
    value: 'same-week-support',
    label: 'Same-week tutoring support',
    description: 'Ask for near-term support where tutor availability allows.',
  },
  {
    value: 'ongoing-tutoring',
    label: 'Ongoing tutoring',
    description:
      'Set up regular support for schoolwork, confidence, and long-term goals.',
  },
] as const;

export type ClassRequestIntent = (typeof CLASS_REQUEST_INTENT_OPTIONS)[number]['value'];

export const CLASS_REQUEST_INTENT_LABELS: Record<ClassRequestIntent, string> =
  CLASS_REQUEST_INTENT_OPTIONS.reduce(
    (labels, option) => ({
      ...labels,
      [option.value]: option.label,
    }),
    {} as Record<ClassRequestIntent, string>,
  );

export function isClassRequestIntent(value: unknown): value is ClassRequestIntent {
  return (
    typeof value === 'string' &&
    CLASS_REQUEST_INTENT_OPTIONS.some((option) => option.value === value)
  );
}

/** Longest tutor name or referrer a class request accepts, after trimming. */
export const CLASS_REQUEST_TUTOR_FIELD_MAX_LENGTH = 120;

/**
 * Body of `POST /onboarding/class-request`.
 *
 * `preferredTutorName` is set when the family already has a specific tutor in
 * mind; `tutorReferredBy` (who recommended that tutor) is only meaningful
 * alongside it and is ignored otherwise.
 */
export type ClassRequestPayload = {
  requestIntent: ClassRequestIntent;
  studentProfileIds: string[];
  subjects: string[];
  otherSubject?: string | null;
  learningGoals: string;
  specialRequirements?: string | null;
  preferredTutorName?: string | null;
  tutorReferredBy?: string | null;
};

/**
 * How a subject the family picked is sent in a class request. The API accepts
 * the standard subjects by name; any other subject, such as one an organization
 * added to its catalog, goes as "Other" with its name.
 */
export function classRequestSubjectFields(subject: string): {
  subjects: string[];
  otherSubject: string | null;
} {
  const name = subject.trim();
  const standard = STANDARD_SUBJECT_OPTIONS.find(
    (option) => option.toLowerCase() === name.toLowerCase(),
  );
  return standard
    ? { subjects: [standard], otherSubject: null }
    : { subjects: [OTHER_SUBJECT_OPTION], otherSubject: name };
}
