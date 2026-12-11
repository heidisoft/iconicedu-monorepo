import React, { useRef, useState } from 'react';
import {
  Keyboard,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { BirthYearSelect } from '@/components/auth/birth-year-select';
import { GradeLevelSelect, type GradeOption } from '@/components/auth/grade-level-select';

export type FirstChildDraft = {
  firstName: string;
  lastName: string;
  birthYear: string;
  grade: string | null;
};

/**
 * The message for the first missing field, or null when the child can be
 * saved. The wizard keeps its button pressable on this step and shows this
 * message, because a dimmed button alone does not tell a parent what to fix.
 */
export function firstChildMissingFieldError(draft: FirstChildDraft): string | null {
  if (!draft.firstName.trim()) return "Please enter your child's first name.";
  if (!draft.lastName.trim()) return "Please enter your child's last name.";
  if (!/^\d{4}$/.test(draft.birthYear)) return "Please enter your child's birth year.";
  if (!draft.grade) return "Please select your child's grade level.";
  return null;
}

type FirstChildFieldStyles = {
  label: StyleProp<TextStyle>;
  inputWrap: StyleProp<ViewStyle>;
  inputWrapFocused: StyleProp<ViewStyle>;
  input: StyleProp<TextStyle>;
  placeholderColor: string;
};

type Props = {
  firstName: string;
  setFirstName: (value: string) => void;
  lastName: string;
  setLastName: (value: string) => void;
  birthYear: string;
  setBirthYear: (value: string) => void;
  grade: string | null;
  setGrade: (value: string) => void;
  gradeOptions: GradeOption[];
  s: FirstChildFieldStyles;
};

export function FirstChildFields({
  firstName,
  setFirstName,
  lastName,
  setLastName,
  birthYear,
  setBirthYear,
  grade,
  setGrade,
  gradeOptions,
  s,
}: Props) {
  const [focusedField, setFocusedField] = useState<'firstName' | 'lastName' | null>(null);
  const lastNameRef = useRef<TextInput>(null);

  return (
    <>
      <Text style={s.label}>Child First Name</Text>
      <View style={[s.inputWrap, focusedField === 'firstName' && s.inputWrapFocused]}>
        <TextInput
          style={s.input}
          testID="onboarding-child-first-name"
          accessibilityLabel="Child first name"
          value={firstName}
          onChangeText={setFirstName}
          placeholder="First name"
          placeholderTextColor={s.placeholderColor}
          autoCapitalize="words"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => lastNameRef.current?.focus()}
          onFocus={() => setFocusedField('firstName')}
          onBlur={() => setFocusedField(null)}
        />
      </View>

      <Text style={s.label}>Child Last Name</Text>
      <View style={[s.inputWrap, focusedField === 'lastName' && s.inputWrapFocused]}>
        <TextInput
          ref={lastNameRef}
          style={s.input}
          testID="onboarding-child-last-name"
          accessibilityLabel="Child last name"
          value={lastName}
          onChangeText={setLastName}
          placeholder="Last name"
          placeholderTextColor={s.placeholderColor}
          autoCapitalize="words"
          // The pickers below are not text inputs, so close the keyboard to
          // reveal them (and the Continue button) instead of a dead "next" key.
          returnKeyType="done"
          onSubmitEditing={() => Keyboard.dismiss()}
          onFocus={() => setFocusedField('lastName')}
          onBlur={() => setFocusedField(null)}
        />
      </View>

      <Text style={s.label}>Year of Birth</Text>
      <BirthYearSelect value={birthYear} onChange={setBirthYear} />

      <Text style={s.label}>Grade Level</Text>
      <GradeLevelSelect value={grade} onChange={setGrade} options={gradeOptions} />
    </>
  );
}
