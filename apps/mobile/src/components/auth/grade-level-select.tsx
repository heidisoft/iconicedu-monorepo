import React, { useMemo } from 'react';
import type { GradeLevel } from '@iconicedu/shared-types';
import { ChoiceSelect } from '@/components/forms/choice-select';

export type GradeOption = { value: GradeLevel; label: string };
type Props = {
  disabled?: boolean;
  value: string | null;
  onChange: (value: string) => void;
  options: readonly GradeOption[];
};

export function GradeLevelSelect({ value, onChange, options, disabled = false }: Props) {
  const choices = useMemo(
    () => options.map((option) => ({ id: option.value, label: option.label })),
    [options],
  );
  return (
    <ChoiceSelect
      testID="onboarding-grade"
      label="Grade level"
      value={value}
      options={choices}
      onChange={onChange}
      disabled={disabled}
      placeholder="Select grade"
      searchPlaceholder="Search grade level"
      closeLabel="Close grade level picker"
      emptyMessage="No grade levels found. Try another grade."
    />
  );
}
