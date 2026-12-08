import { NativeSheet } from '@/components/sheets/native-sheet';
import { SheetHeader } from '@/components/sheets/option-sheet';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { ChevronDown } from 'lucide-react-native';
import { SearchableSelectionSheet } from '@/components/sheets/native-selection-sheet';
import {
  CLASS_REQUEST_TUTOR_FIELD_MAX_LENGTH,
  OTHER_SUBJECT_OPTION,
  STANDARD_SUBJECT_OPTIONS,
} from '@iconicedu/shared-types';
import { useTheme } from '@/providers/theme-provider';
import { submitClassRequest } from '@/lib/api/queries';
import { ProfileTextInput } from '@/components/profile/profile-text-input';

export type RequestableStudent = { profileId: string; displayName: string };
/** A subject a guardian can book now because a tutor teaches it. */
export type BookableSubject = { subjectId: string; name: string };
const SUBJECTS = [...STANDARD_SUBJECT_OPTIONS, OTHER_SUBJECT_OPTION];
type TutorPreference = 'match' | 'specific';
const TUTOR_PREFERENCES: Array<{
  value: TutorPreference;
  title: string;
  description: string;
}> = [
  {
    value: 'match',
    title: 'Help me find a tutor',
    description: 'We’ll suggest tutors who suit your goals and schedule.',
  },
  {
    value: 'specific',
    title: 'I have a specific tutor in mind',
    description: 'For example, a tutor a friend or your school recommended.',
  },
];

export function ClassRequestSheet({
  visible,
  onClose,
  students,
  defaultStudentIds,
  onCreated,
  bookableSubjects = [],
  onBook,
}: {
  visible: boolean;
  onClose: () => void;
  students: RequestableStudent[];
  defaultStudentIds: string[];
  onCreated: (channelId: string) => void;
  /** Subjects with tutors go to booking; only the rest can be requested. */
  bookableSubjects?: BookableSubject[];
  onBook?: (subjectId: string) => void;
}) {
  const { colors } = useTheme();
  const canBook = Boolean(onBook) && bookableSubjects.length > 0;
  const requestSubjects = React.useMemo(() => {
    if (!canBook) return SUBJECTS;
    const key = (subject: string) => subject.trim().replace(/\s+/g, ' ').toLowerCase();
    const bookable = new Set(bookableSubjects.map((subject) => key(subject.name)));
    return SUBJECTS.filter((subject) => !bookable.has(key(subject)));
  }, [bookableSubjects, canBook]);
  const [studentIds, setStudentIds] = useState(defaultStudentIds);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [otherSubject, setOtherSubject] = useState('');
  const [goals, setGoals] = useState('');
  const [notes, setNotes] = useState('');
  const [tutorPreference, setTutorPreference] = useState<TutorPreference>('match');
  const [tutorName, setTutorName] = useState('');
  const [tutorReferredBy, setTutorReferredBy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState<'students' | 'subjects' | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const submitting = useRef(false);
  const active = useRef(visible);
  // The sheet is a router screen: navigating before it has gone lets its own
  // dismissal pop the new screen instead, so booking waits for onDidDismiss.
  const bookAfterDismiss = useRef<string | null>(null);
  active.current = visible;
  useEffect(() => {
    if (!visible) return;
    if (!submitting.current) setBusy(false);
    setStudentIds(defaultStudentIds);
    setSubjects([]);
    setOtherSubject('');
    setGoals('');
    setNotes('');
    setTutorPreference('match');
    setTutorName('');
    setTutorReferredBy('');
    setError(null);
    setPicker(null);
  }, [visible, defaultStudentIds]);
  useEffect(
    () => () => {
      active.current = false;
    },
    [],
  );

  function close() {
    if (!submitting.current) {
      active.current = false;
      onClose();
    }
  }
  async function submit() {
    if (submitting.current) return;
    const allowedIds = new Set(students.map((s) => s.profileId));
    if (!studentIds.length || studentIds.some((id) => !allowedIds.has(id))) {
      setError('Select at least one student.');
      return;
    }
    if (!subjects.length) {
      setError('Select at least one subject.');
      return;
    }
    if (subjects.includes(OTHER_SUBJECT_OPTION) && !otherSubject.trim()) {
      setError('Enter the custom subject when "Other" is selected.');
      return;
    }
    const wantsSpecificTutor = tutorPreference === 'specific';
    if (wantsSpecificTutor && !tutorName.trim()) {
      setError('Enter the tutor’s name, or choose “Help me find a tutor”.');
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await submitClassRequest({
        requestIntent: 'ongoing-tutoring',
        studentProfileIds: studentIds,
        subjects,
        otherSubject: subjects.includes(OTHER_SUBJECT_OPTION)
          ? otherSubject.trim()
          : null,
        learningGoals: goals.trim(),
        specialRequirements: notes.trim() || null,
        preferredTutorName: wantsSpecificTutor ? tutorName.trim() : null,
        tutorReferredBy: wantsSpecificTutor ? tutorReferredBy.trim() || null : null,
      });
      if (active.current) {
        onClose();
        onCreated(response.channelId);
      }
    } catch (failure) {
      if (active.current)
        setError(
          failure instanceof Error && failure.message
            ? failure.message
            : 'Unable to create class request.',
        );
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
    }
  }
  function choose(which: 'students' | 'subjects') {
    if (busy) return;
    Keyboard.dismiss();
    setSelection(which === 'students' ? studentIds : subjects);
    setPicker(which);
  }
  const labelStyle = { color: colors.text, fontSize: 17, fontWeight: '600' as const };
  const helperStyle = { color: colors.textMuted, fontSize: 15, lineHeight: 23 };
  function select(label: string, selected: string, which: 'students' | 'subjects') {
    return (
      <View style={{ gap: 10 }}>
        <Text style={labelStyle}>{label} *</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Select ${which}`}
          accessibilityState={{ disabled: busy, expanded: picker === which }}
          accessibilityValue={{ text: selected || `Choose ${which}` }}
          disabled={busy}
          onPress={() => choose(which)}
          style={{
            minHeight: 60,
            padding: 16,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <Text
            style={{
              color: selected ? colors.text : colors.textMuted,
              flex: 1,
              fontSize: 17,
              lineHeight: 25,
            }}
          >
            {selected || `Choose ${which}`}
          </Text>
          <ChevronDown size={20} color={colors.textMuted} />
        </Pressable>
        <Text style={helperStyle}>
          {which === 'students'
            ? 'You can select more than one child.'
            : 'Choose all that apply, or select Other.'}
        </Text>
      </View>
    );
  }
  return (
    <NativeSheet
      fullScreen
      visible={visible}
      onDidDismiss={() => {
        const subjectId = bookAfterDismiss.current;
        bookAfterDismiss.current = null;
        if (subjectId) onBook?.(subjectId);
      }}
      onClose={() => {
        if (picker) setPicker(null);
        else close();
      }}
    >
      <View style={{ flex: 1 }}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <SheetHeader
            title="Explore Classes"
            onClose={close}
            closeAccessibilityLabel="Close class request"
            buttonDisabled={busy}
            colors={colors}
          />
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ padding: 20, gap: 28, paddingBottom: 32 }}
          >
            {canBook && (
              <View
                accessibilityLabel="Book a class now"
                style={{
                  gap: 12,
                  padding: 20,
                  borderRadius: 20,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                }}
              >
                <Text accessibilityRole="header" style={labelStyle}>
                  Book a class now
                </Text>
                <Text style={helperStyle}>
                  These subjects have tutors ready. Choose one to pick a weekly time and
                  book it.
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  {bookableSubjects.map((subject) => (
                    <Pressable
                      key={subject.subjectId}
                      accessibilityRole="button"
                      accessibilityLabel={`Book ${subject.name}`}
                      accessibilityState={{ disabled: busy }}
                      disabled={busy}
                      onPress={() => {
                        Keyboard.dismiss();
                        bookAfterDismiss.current = subject.subjectId;
                        active.current = false;
                        onClose();
                      }}
                      style={{
                        minHeight: 44,
                        paddingHorizontal: 16,
                        borderRadius: 22,
                        borderWidth: 1,
                        borderColor: colors.action,
                        backgroundColor: colors.actionSubtle,
                        justifyContent: 'center',
                      }}
                    >
                      <Text
                        style={{ color: colors.action, fontSize: 16, fontWeight: '600' }}
                      >
                        {subject.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}
            {canBook && (
              <Text accessibilityRole="header" style={labelStyle}>
                Request another subject
              </Text>
            )}
            <Text style={{ ...helperStyle, color: colors.text }}>
              {canBook
                ? 'Not listed above? Share a few details and someone from our team will reach out to you in Messages to find a tutor.'
                : 'Share a few details and someone from our team will reach out to you in Messages to help find the right class. It only takes a minute.'}
            </Text>
            {select(
              'Students',
              students
                .filter((s) => studentIds.includes(s.profileId))
                .map((s) => s.displayName)
                .join(', '),
              'students',
            )}
            {select('Subjects', subjects.join(', '), 'subjects')}
            {subjects.includes(OTHER_SUBJECT_OPTION) && (
              <View style={{ gap: 10 }}>
                <Text style={labelStyle}>Other subject *</Text>
                <ProfileTextInput
                  accessibilityLabel="Other subject"
                  value={otherSubject}
                  onChangeText={setOtherSubject}
                  editable={!busy}
                  placeholder="Enter a subject"
                  autoCapitalize="sentences"
                />
              </View>
            )}
            <View style={{ gap: 10 }}>
              <Text style={labelStyle}>Tutor</Text>
              <Text style={helperStyle}>Do you already have a tutor in mind?</Text>
              <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
                {TUTOR_PREFERENCES.map((option) => {
                  const selected = tutorPreference === option.value;
                  return (
                    <Pressable
                      key={option.value}
                      accessibilityRole="radio"
                      accessibilityLabel={option.title}
                      accessibilityHint={option.description}
                      accessibilityState={{ checked: selected, disabled: busy }}
                      disabled={busy}
                      onPress={() => {
                        setTutorPreference(option.value);
                        setError(null);
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 14,
                        padding: 16,
                        borderRadius: 16,
                        borderWidth: selected ? 2 : 1,
                        borderColor: selected ? colors.action : colors.border,
                        backgroundColor: selected ? colors.actionSubtle : colors.card,
                      }}
                    >
                      <View
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 11,
                          borderWidth: 2,
                          borderColor: selected ? colors.action : colors.textMuted,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {selected ? (
                          <View
                            style={{
                              width: 10,
                              height: 10,
                              borderRadius: 5,
                              backgroundColor: colors.action,
                            }}
                          />
                        ) : null}
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ ...labelStyle, fontSize: 16 }}>
                          {option.title}
                        </Text>
                        <Text style={{ ...helperStyle, fontSize: 14, lineHeight: 20 }}>
                          {option.description}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            {tutorPreference === 'specific' && (
              <>
                <View style={{ gap: 10 }}>
                  <Text style={labelStyle}>Tutor’s name *</Text>
                  <ProfileTextInput
                    accessibilityLabel="Tutor’s name"
                    value={tutorName}
                    onChangeText={setTutorName}
                    editable={!busy}
                    maxLength={CLASS_REQUEST_TUTOR_FIELD_MAX_LENGTH}
                    placeholder="Tutor’s full name"
                    autoCapitalize="words"
                  />
                </View>
                <View style={{ gap: 10 }}>
                  <Text style={labelStyle}>
                    Who referred this tutor? <Text style={helperStyle}>(optional)</Text>
                  </Text>
                  <Text style={helperStyle}>
                    A friend, another parent or your school. It helps us connect you with
                    the right person.
                  </Text>
                  <ProfileTextInput
                    accessibilityLabel="Who referred this tutor"
                    value={tutorReferredBy}
                    onChangeText={setTutorReferredBy}
                    editable={!busy}
                    maxLength={CLASS_REQUEST_TUTOR_FIELD_MAX_LENGTH}
                    placeholder="Their name or how you heard about them"
                    autoCapitalize="sentences"
                  />
                </View>
              </>
            )}
            <View style={{ gap: 10 }}>
              <Text style={labelStyle}>
                Learning goals <Text style={helperStyle}>(optional)</Text>
              </Text>
              <Text style={helperStyle}>
                Which topics or skills would you like the tutor to focus on?
              </Text>
              <ProfileTextInput
                accessibilityLabel="Learning goals"
                value={goals}
                onChangeText={setGoals}
                editable={!busy}
                multiline
                placeholder="Describe the support you want"
                style={{ fontSize: 17, lineHeight: 25 }}
              />
            </View>
            <View style={{ gap: 10 }}>
              <Text style={labelStyle}>
                Special requirements <Text style={helperStyle}>(optional)</Text>
              </Text>
              <Text style={helperStyle}>
                Share any accommodations, learning preferences or notes for the tutor.
              </Text>
              <ProfileTextInput
                accessibilityLabel="Special requirements"
                value={notes}
                onChangeText={setNotes}
                editable={!busy}
                multiline
                placeholder="Anything else we should know?"
                style={{ fontSize: 17, lineHeight: 25 }}
              />
            </View>
            {error ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={{ color: colors.red, fontSize: 16, lineHeight: 24 }}
              >
                {error}
              </Text>
            ) : null}
            <View
              accessibilityLabel="What happens next"
              style={{
                gap: 16,
                padding: 20,
                borderRadius: 20,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.card,
              }}
            >
              <Text accessibilityRole="header" style={labelStyle}>
                What happens next
              </Text>
              {[
                {
                  title: 'Your request goes to our team',
                  body: 'We open a private conversation in Messages, just between you and our team.',
                },
                {
                  title: 'We reach out to you',
                  body:
                    tutorPreference === 'specific'
                      ? `Someone from our team will message you about ${
                          tutorName.trim() || 'your tutor'
                        } and the best next steps.`
                      : 'Someone from our team will message you to talk through goals, schedule and tutor options.',
                },
                {
                  title: 'Nothing is booked yet',
                  body: 'No class is booked and no payment is taken until you confirm.',
                },
              ].map((step, index) => (
                <View key={step.title} style={{ flexDirection: 'row', gap: 14 }}>
                  <View
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 14,
                      backgroundColor: colors.actionSubtle,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text
                      style={{ color: colors.action, fontSize: 14, fontWeight: '700' }}
                    >
                      {index + 1}
                    </Text>
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ ...labelStyle, fontSize: 16 }}>{step.title}</Text>
                    <Text style={{ ...helperStyle, fontSize: 14, lineHeight: 20 }}>
                      {step.body}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </ScrollView>
          <View
            style={{
              paddingHorizontal: 20,
              paddingVertical: 16,
              borderTopWidth: 1,
              borderTopColor: colors.border,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Submit request"
              accessibilityState={{ disabled: busy, busy }}
              disabled={busy}
              onPress={() => void submit()}
              style={{
                minHeight: 54,
                borderRadius: 18,
                padding: 16,
                backgroundColor: colors.action,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: busy ? 0.6 : 1,
              }}
            >
              {busy ? (
                <ActivityIndicator
                  accessibilityLabel="Submitting class request"
                  color={colors.actionForeground}
                />
              ) : (
                <Text
                  style={{
                    color: colors.actionForeground,
                    fontSize: 17,
                    fontWeight: '600',
                  }}
                >
                  Submit request
                </Text>
              )}
            </Pressable>
          </View>
        </KeyboardAvoidingView>
        {picker && (
          <SearchableSelectionSheet
            visible
            title={picker === 'students' ? 'Select students' : 'Select subjects'}
            options={
              picker === 'students'
                ? students.map((s) => ({ id: s.profileId, label: s.displayName }))
                : requestSubjects.map((id) => ({ id, label: id }))
            }
            selectedIds={selection}
            preserveOrder
            colors={colors}
            searchPlaceholder={
              picker === 'students' ? 'Search students' : 'Search subjects'
            }
            closeLabel="Cancel selection"
            emptyMessage="No matching options"
            onSelect={(option) =>
              setSelection((current) =>
                current.includes(option.id)
                  ? current.filter((id) => id !== option.id)
                  : [...current, option.id],
              )
            }
            onClose={() => setPicker(null)}
            onDone={() => {
              if (picker === 'students') setStudentIds(selection);
              else setSubjects(selection);
              setError(null);
              setPicker(null);
            }}
          />
        )}
      </View>
    </NativeSheet>
  );
}
