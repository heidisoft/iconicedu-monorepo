import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ClassRequestSheet } from './class-request-sheet';
const mockSubmit = jest.fn();
const mockClose = jest.fn();
const mockCreated = jest.fn();
jest.mock('@/lib/api/queries', () => ({
  submitClassRequest: (...args: unknown[]) => mockSubmit(...args),
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: require('react-native').View,
  SafeAreaView: require('react-native').View,
}));
const props = {
  visible: true,
  onClose: mockClose,
  onCreated: mockCreated,
  students: [
    { profileId: 'child-1', displayName: 'Child One' },
    { profileId: 'child-2', displayName: 'Child Two' },
  ],
  defaultStudentIds: ['child-1'],
};
beforeEach(() => {
  jest.clearAllMocks();
  mockSubmit.mockResolvedValue({ success: true, channelId: 'request-1' });
});
function subjects(...values: string[]) {
  fireEvent.press(screen.getByLabelText('Select subjects'));
  for (const value of values) fireEvent.press(screen.getByLabelText(value));
  fireEvent.press(screen.getByLabelText('Done selecting'));
}
it('uses compact selectors rather than the old chip wall and keeps all inputs accessible', () => {
  render(<ClassRequestSheet {...props} />);
  expect(screen.getByLabelText('Select students').props.accessibilityValue.text).toBe(
    'Child One',
  );
  expect(screen.getByLabelText('Select subjects')).toBeTruthy();
  expect(screen.queryByText('Math')).toBeNull();
  expect(screen.queryByText('Child Two')).toBeNull();
  expect(screen.getByLabelText('Learning goals')).toBeTruthy();
  expect(screen.getByLabelText('Special requirements')).toBeTruthy();
});
it('opens straight to the form without the promotional banner', () => {
  render(<ClassRequestSheet {...props} />);
  expect(screen.queryByText('Let’s find their next class.')).toBeNull();
  expect(screen.getByText('Explore Classes')).toBeTruthy();
  expect(screen.getByLabelText('Select students')).toBeTruthy();
});
it('supports multiple students and subjects and preserves choices across searches', () => {
  render(<ClassRequestSheet {...props} />);
  fireEvent.press(screen.getByLabelText('Select students'));
  fireEvent.press(screen.getByLabelText('Child Two'));
  fireEvent.press(screen.getByLabelText('Done selecting'));
  expect(screen.getByLabelText('Select students').props.accessibilityValue.text).toBe(
    'Child One, Child Two',
  );
  fireEvent.press(screen.getByLabelText('Select subjects'));
  fireEvent.press(screen.getByLabelText('Math'));
  fireEvent.changeText(screen.getByLabelText('Search subjects'), 'science');
  fireEvent.press(screen.getByLabelText('Science'));
  fireEvent.press(screen.getByLabelText('Done selecting'));
  expect(screen.getByLabelText('Select subjects').props.accessibilityValue.text).toBe(
    'Math, Science',
  );
});
it('discards picker changes on Cancel without closing the request or losing text', () => {
  render(<ClassRequestSheet {...props} />);
  fireEvent.changeText(screen.getByLabelText('Learning goals'), 'Fractions');
  subjects('Math');
  fireEvent.press(screen.getByLabelText('Select subjects'));
  fireEvent.press(screen.getByLabelText('Science'));
  fireEvent.press(screen.getByLabelText('Cancel selection'));
  expect(screen.getByLabelText('Select subjects').props.accessibilityValue.text).toBe(
    'Math',
  );
  expect(screen.getByLabelText('Learning goals').props.value).toBe('Fractions');
  expect(mockClose).not.toHaveBeenCalled();
  expect(mockSubmit).not.toHaveBeenCalled();
});
it('validates empty students, empty subjects and a missing custom subject', () => {
  render(<ClassRequestSheet {...props} defaultStudentIds={[]} />);
  fireEvent.press(screen.getByLabelText('Submit request'));
  expect(screen.getByText('Select at least one student.')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Select students'));
  fireEvent.press(screen.getByLabelText('Child One'));
  fireEvent.press(screen.getByLabelText('Done selecting'));
  fireEvent.press(screen.getByLabelText('Submit request'));
  expect(screen.getByText('Select at least one subject.')).toBeTruthy();
  subjects('Other');
  fireEvent.press(screen.getByLabelText('Submit request'));
  expect(
    screen.getByText('Enter the custom subject when "Other" is selected.'),
  ).toBeTruthy();
  expect(mockSubmit).not.toHaveBeenCalled();
});
it('submits the same authenticated request contract with all selected students and subjects', async () => {
  render(<ClassRequestSheet {...props} />);
  fireEvent.press(screen.getByLabelText('Select students'));
  fireEvent.press(screen.getByLabelText('Child Two'));
  fireEvent.press(screen.getByLabelText('Done selecting'));
  subjects('Math', 'Other');
  fireEvent.changeText(screen.getByLabelText('Other subject'), ' Robotics ');
  fireEvent.changeText(screen.getByLabelText('Learning goals'), ' Fractions ');
  fireEvent.changeText(screen.getByLabelText('Special requirements'), ' Captions ');
  fireEvent.press(screen.getByLabelText('Submit request'));
  await waitFor(() => expect(mockCreated).toHaveBeenCalledWith('request-1'));
  expect(mockSubmit).toHaveBeenCalledWith({
    requestIntent: 'ongoing-tutoring',
    studentProfileIds: ['child-1', 'child-2'],
    subjects: ['Math', 'Other'],
    otherSubject: 'Robotics',
    learningGoals: 'Fractions',
    specialRequirements: 'Captions',
    preferredTutorName: null,
    tutorReferredBy: null,
  });
  expect(mockClose).toHaveBeenCalledTimes(1);
});
it('explains up front and at the end that our team will reach out and nothing is booked', () => {
  render(<ClassRequestSheet {...props} />);
  expect(screen.getByText(/someone from our team will reach out to you/)).toBeTruthy();
  expect(screen.getByText('What happens next')).toBeTruthy();
  expect(screen.getByText('Your request goes to our team')).toBeTruthy();
  expect(
    screen.getByText('No class is booked and no payment is taken until you confirm.'),
  ).toBeTruthy();
});
it('defaults to matching a tutor and hides the tutor fields', () => {
  render(<ClassRequestSheet {...props} />);
  expect(
    screen.getByLabelText('Help me find a tutor').props.accessibilityState.checked,
  ).toBe(true);
  expect(screen.queryByLabelText('Tutor’s name')).toBeNull();
  expect(screen.queryByLabelText('Who referred this tutor')).toBeNull();
});
it('requires a tutor name when the family has a specific tutor in mind', () => {
  render(<ClassRequestSheet {...props} />);
  subjects('Math');
  fireEvent.press(screen.getByLabelText('I have a specific tutor in mind'));
  fireEvent.press(screen.getByLabelText('Submit request'));
  expect(
    screen.getByText('Enter the tutor’s name, or choose “Help me find a tutor”.'),
  ).toBeTruthy();
  expect(mockSubmit).not.toHaveBeenCalled();
});
it('sends the requested tutor and referrer and personalises the next steps', async () => {
  render(<ClassRequestSheet {...props} />);
  subjects('Math');
  fireEvent.press(screen.getByLabelText('I have a specific tutor in mind'));
  fireEvent.changeText(screen.getByLabelText('Tutor’s name'), ' Ms Example ');
  fireEvent.changeText(
    screen.getByLabelText('Who referred this tutor'),
    ' Another parent ',
  );
  expect(screen.getByText(/message you about Ms Example/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Submit request'));
  await waitFor(() => expect(mockCreated).toHaveBeenCalledWith('request-1'));
  expect(mockSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      preferredTutorName: 'Ms Example',
      tutorReferredBy: 'Another parent',
    }),
  );
});
it('drops tutor details when the family switches back to matching', async () => {
  render(<ClassRequestSheet {...props} />);
  subjects('Math');
  fireEvent.press(screen.getByLabelText('I have a specific tutor in mind'));
  fireEvent.changeText(screen.getByLabelText('Tutor’s name'), 'Ms Example');
  fireEvent.press(screen.getByLabelText('Help me find a tutor'));
  fireEvent.press(screen.getByLabelText('Submit request'));
  await waitFor(() => expect(mockSubmit).toHaveBeenCalled());
  expect(mockSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ preferredTutorName: null, tutorReferredBy: null }),
  );
});
it('retains edits after failure and supports retry', async () => {
  mockSubmit.mockRejectedValueOnce(new Error('Please try again.'));
  render(<ClassRequestSheet {...props} />);
  subjects('Math');
  fireEvent.changeText(screen.getByLabelText('Learning goals'), 'Fractions');
  fireEvent.press(screen.getByLabelText('Submit request'));
  await screen.findByText('Please try again.');
  expect(screen.getByLabelText('Learning goals').props.value).toBe('Fractions');
  expect(mockClose).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Submit request'));
  await waitFor(() => expect(mockCreated).toHaveBeenCalledWith('request-1'));
});
it('guards double submissions and cannot close while submitting', async () => {
  let resolve!: (value: { channelId: string }) => void;
  mockSubmit.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  render(<ClassRequestSheet {...props} />);
  subjects('Math');
  fireEvent.press(screen.getByLabelText('Submit request'));
  fireEvent.press(screen.getByLabelText('Submit request'));
  fireEvent.press(screen.getByLabelText('Close class request'));
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockClose).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Select students').props.accessibilityState.disabled).toBe(
    true,
  );
  await act(async () => resolve({ channelId: 'request-1' }));
});
it('resets after closing and does not create a request on cancel', () => {
  const view = render(<ClassRequestSheet {...props} />);
  subjects('Math');
  fireEvent.changeText(screen.getByLabelText('Learning goals'), 'Draft');
  fireEvent.press(screen.getByLabelText('Close class request'));
  expect(mockSubmit).not.toHaveBeenCalled();
  view.rerender(<ClassRequestSheet {...props} visible={false} />);
  view.rerender(<ClassRequestSheet {...props} />);
  expect(screen.getByLabelText('Select subjects').props.accessibilityValue.text).toBe(
    'Choose subjects',
  );
  expect(screen.getByLabelText('Learning goals').props.value).toBe('');
});

it('does not send a stale custom subject when Other is deselected', async () => {
  render(<ClassRequestSheet {...props} />);
  subjects('Other');
  fireEvent.changeText(screen.getByLabelText('Other subject'), 'Robotics');
  subjects('Other', 'Math');
  fireEvent.press(screen.getByLabelText('Submit request'));
  await waitFor(() => expect(mockCreated).toHaveBeenCalled());
  expect(mockSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ subjects: ['Math'], otherSubject: null }),
  );
});
it('does not navigate after an in-flight request completes on an unmounted screen', async () => {
  let resolve!: (value: { channelId: string }) => void;
  mockSubmit.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = render(<ClassRequestSheet {...props} />);
  subjects('Math');
  fireEvent.press(screen.getByLabelText('Submit request'));
  view.unmount();
  await act(async () => resolve({ channelId: 'request-1' }));
  expect(mockCreated).not.toHaveBeenCalled();
  expect(mockClose).not.toHaveBeenCalled();
});
it('sends a guardian to booking for a subject with tutors and requests only the rest', () => {
  const book = jest.fn();
  const sheet = (visible: boolean) => (
    <ClassRequestSheet
      {...props}
      visible={visible}
      bookableSubjects={[{ subjectId: 'subject-math', name: 'Math' }]}
      onBook={book}
    />
  );
  const view = render(sheet(true));
  expect(screen.getByText('Book a class now')).toBeTruthy();
  expect(screen.getByText('Request another subject')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Select subjects'));
  expect(screen.queryByLabelText('Math')).toBeNull();
  expect(screen.getByLabelText('Science')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Cancel selection'));
  fireEvent.press(screen.getByLabelText('Book Math'));
  expect(mockClose).toHaveBeenCalled();
  // Booking opens only once the sheet has gone, so its dismissal cannot pop it.
  expect(book).not.toHaveBeenCalled();
  view.rerender(sheet(false));
  expect(book).toHaveBeenCalledWith('subject-math');
  expect(mockSubmit).not.toHaveBeenCalled();
});
it('stays a request when no subject can be booked', () => {
  render(<ClassRequestSheet {...props} bookableSubjects={[]} onBook={jest.fn()} />);
  expect(screen.queryByText('Book a class now')).toBeNull();
  fireEvent.press(screen.getByLabelText('Select subjects'));
  expect(screen.getByLabelText('Math')).toBeTruthy();
});
