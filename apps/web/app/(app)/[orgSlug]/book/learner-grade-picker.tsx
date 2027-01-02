'use client';

import * as React from 'react';
import { optionsForCountry } from '@iconicedu/shared-types';
import { Button, Label, Loader2 } from '@iconicedu/ui-web';

const GRADE_OPTIONS = optionsForCountry('global');

/**
 * REQ-001: a learner without a grade gets one here, inside the booking flow,
 * so the family can see times without leaving for the profile. Changing a
 * grade that is already set stays in the profile.
 */
export function LearnerGradePicker({
  learnerName,
  busy,
  onSave,
}: {
  learnerName: string;
  busy: boolean;
  onSave: (gradeLevel: string) => void;
}) {
  const [grade, setGrade] = React.useState('');
  const id = React.useId();
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border p-4">
      <Label htmlFor={id}>What grade is {learnerName} in?</Label>
      <p className="text-sm text-muted-foreground">
        We use it to show tutors who teach that grade. You can change it later in their
        profile.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id={id}
          value={grade}
          onChange={(event) => setGrade(event.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="">Choose a grade</option>
          {GRADE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <Button size="sm" disabled={!grade || busy} onClick={() => onSave(grade)}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          Save grade
        </Button>
      </div>
    </div>
  );
}
