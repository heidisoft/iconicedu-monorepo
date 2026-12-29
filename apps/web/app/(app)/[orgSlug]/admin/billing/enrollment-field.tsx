'use client';

import type { BillingLookupsVM } from '@iconicedu/shared-types';
import {
  LookupSelect,
  lookupOptions,
  type LookupOption,
} from '@iconicedu/web/components/admin/lookup-select';

/** A student of the class a form was opened from, so staff don't look them up. */
export type ClassStudent = {
  enrollmentId: string;
  familyId: string;
  name: string;
  status: 'active' | 'paused' | 'withdrawn';
  /** Prepaid now, or set to be. */
  prepaid: boolean;
  allowance: { weeks: number; source: 'class' | 'family' | 'academy' };
};

const studentOptions = (students: ClassStudent[]): LookupOption[] =>
  students.map((student) => ({
    value: student.enrollmentId,
    label:
      student.status === 'active' ? student.name : `${student.name} (${student.status})`,
  }));

/**
 * Whose booking a staff form acts on. In a class with one student there is nothing to
 * choose; a group class picks a student; Billing's own pages pick any enrollment.
 */
export function EnrollmentField({
  id,
  students,
  lookups,
  value,
  onChange,
}: {
  id: string;
  students?: ClassStudent[];
  lookups: BillingLookupsVM | null;
  value?: string;
  onChange?: (value: string) => void;
}) {
  const [only, ...others] = students ?? [];
  if (only && !others.length)
    return <input type="hidden" name="enrollmentId" value={only.enrollmentId} />;
  return (
    <LookupSelect
      id={id}
      name="enrollmentId"
      label={students ? 'Student' : 'Enrollment'}
      required
      options={students ? studentOptions(students) : lookupOptions.enrollments(lookups)}
      value={value}
      onChange={onChange}
    />
  );
}
