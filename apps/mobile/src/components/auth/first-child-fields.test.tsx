import React from 'react';
import { Keyboard, TextInput } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { GradeLevel } from '@iconicedu/shared-types';
import { FirstChildFields, firstChildMissingFieldError } from './first-child-fields';

const styles = {
  label: {},
  inputWrap: {},
  inputWrapFocused: {},
  input: {},
  placeholderColor: '#999',
};

function renderFields(
  overrides: Partial<React.ComponentProps<typeof FirstChildFields>> = {},
) {
  return render(
    <FirstChildFields
      firstName=""
      setFirstName={jest.fn()}
      lastName=""
      setLastName={jest.fn()}
      birthYear=""
      setBirthYear={jest.fn()}
      grade={null}
      setGrade={jest.fn()}
      gradeOptions={[{ value: GradeLevel.Grade2, label: 'Grade 2' }]}
      s={styles}
      {...overrides}
    />,
  );
}

describe('firstChildMissingFieldError', () => {
  const complete = {
    firstName: 'Ada',
    lastName: 'Perera',
    birthYear: '2015',
    grade: GradeLevel.Grade2 as string,
  };

  it('accepts a complete child', () => {
    expect(firstChildMissingFieldError(complete)).toBeNull();
  });

  it('names the first missing field in form order', () => {
    expect(
      firstChildMissingFieldError({ ...complete, firstName: ' ', lastName: '' }),
    ).toBe("Please enter your child's first name.");
    expect(firstChildMissingFieldError({ ...complete, lastName: '  ' })).toBe(
      "Please enter your child's last name.",
    );
    expect(firstChildMissingFieldError({ ...complete, birthYear: '' })).toBe(
      "Please enter your child's birth year.",
    );
    expect(firstChildMissingFieldError({ ...complete, birthYear: '20a5' })).toBe(
      "Please enter your child's birth year.",
    );
    expect(firstChildMissingFieldError({ ...complete, grade: null })).toBe(
      "Please select your child's grade level.",
    );
  });
});

describe('FirstChildFields keyboard flow', () => {
  afterEach(() => jest.restoreAllMocks());

  it('moves from first name to last name on the keyboard next key', () => {
    renderFields();
    const firstName = screen.getByTestId('onboarding-child-first-name');
    expect(firstName.props.returnKeyType).toBe('next');
    expect(firstName.props.submitBehavior).toBe('submit');

    // The React Native Jest mock puts native methods such as focus on the prototype.
    const focus = jest.spyOn(
      TextInput.prototype as unknown as { focus: () => void },
      'focus',
    );

    fireEvent(firstName, 'submitEditing');

    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('closes the keyboard from last name so the pickers and Continue are visible', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    renderFields();
    const lastName = screen.getByTestId('onboarding-child-last-name');
    expect(lastName.props.returnKeyType).toBe('done');

    fireEvent(lastName, 'submitEditing');

    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('still renders the birth year and grade pickers', () => {
    renderFields();
    expect(screen.getByLabelText('Year of birth')).toBeTruthy();
    expect(screen.getByLabelText('Grade level')).toBeTruthy();
  });
});
