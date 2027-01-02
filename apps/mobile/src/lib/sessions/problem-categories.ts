import type { ClassSessionCompletionDisputeCategory } from '@iconicedu/shared-types';

// Same categories (and wording) as the pending-session dispute form in
// ActivityCompletionCheck, so staff see one consistent set of reasons.
export const PROBLEM_CATEGORIES: ReadonlyArray<{
  key: ClassSessionCompletionDisputeCategory;
  label: string;
}> = [
  { key: 'did_not_happen', label: 'Session did not happen' },
  { key: 'teacher_absent', label: 'Teacher absent' },
  { key: 'student_absent', label: 'Student absent' },
  { key: 'technical_issue', label: 'Technical issue' },
  { key: 'other', label: 'Other' },
];

export function problemLabel(category: ClassSessionCompletionDisputeCategory) {
  return PROBLEM_CATEGORIES.find((item) => item.key === category)?.label ?? category;
}
