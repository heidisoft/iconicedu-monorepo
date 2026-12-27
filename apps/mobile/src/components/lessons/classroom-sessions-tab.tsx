import React, { useMemo, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  formatCalendarDate,
  LATE_CANCEL_ALLOWANCE_COPY,
  LESSON_CHANGE_COPY,
  type MyLessonVM,
} from '@iconicedu/shared-types';
import { FamilyExtraLesson } from '@/components/billing/family-extra-lesson';
import { SpaceSessionsTab } from '@/components/messages/space-sessions-tab';
import { useClassroomLessons } from '@/hooks/use-classroom-lessons';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';
import {
  LessonChangeSheet,
  type ChangeableLesson,
  type LessonChange,
} from './lesson-change-sheet';

/**
 * A classroom's Sessions tab. For the guardian who pays for the classroom, it is the only
 * place to reschedule or cancel a lesson, choose a make-up time and book one more lesson
 * (ADR-041). Everyone else sees the sessions alone.
 */
export function ClassroomSessionsTab({
  orgId,
  channelId,
  ...tab
}: { orgId: string; channelId: string } & Omit<
  React.ComponentProps<typeof SpaceSessionsTab>,
  'extras' | 'actionsFor'
>) {
  const { colors } = useTheme();
  const s = useMemo(() => makeBillingStyles(colors), [colors]);
  const { isViewingAsChild } = useFamilyView();
  const { bookings, lessons, refresh } = useClassroomLessons(
    orgId,
    channelId,
    !isViewingAsChild,
  );
  const [change, setChange] = useState<LessonChange | null>(null);

  const open = (mode: LessonChange['mode'], lesson: ChangeableLesson) =>
    setChange({ mode, lesson });

  const pill = (
    label: string,
    lesson: MyLessonVM,
    allowed: boolean,
    press: () => void,
  ) => (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${new Date(lesson.startAt).toLocaleString()}`}
      accessibilityState={{ disabled: !allowed }}
      disabled={!allowed}
      onPress={press}
      style={[s.chip, !allowed && s.disabled]}
    >
      <Text style={s.chipText}>{label}</Text>
    </TouchableOpacity>
  );

  const actionsFor = (session: { lessonRef?: string | null }) => {
    const lesson = session.lessonRef ? lessons.get(session.lessonRef) : undefined;
    if (!lesson) return null;
    const tutorMoved = Boolean(lesson.freeAfterTutorMove);
    return (
      <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
        {tutorMoved ? (
          <Text style={s.muted}>
            {LESSON_CHANGE_COPY.familyTutorMoved(lesson.canReschedule)}
          </Text>
        ) : null}
        <View style={s.chips}>
          {pill(
            tutorMoved ? 'Pick another time' : 'Reschedule',
            lesson,
            lesson.canReschedule,
            () => open('reschedule', lesson),
          )}
          {pill(tutorMoved ? 'Cancel free' : 'Cancel', lesson, lesson.canCancel, () =>
            open('cancel', lesson),
          )}
        </View>
        {!lesson.canReschedule && lesson.moved && !tutorMoved ? (
          <Text style={s.muted}>{LESSON_CHANGE_COPY.movedOnce}</Text>
        ) : null}
      </View>
    );
  };

  const extras = bookings.length ? (
    <View style={{ paddingHorizontal: 12, paddingTop: 12, gap: 8 }}>
      {bookings.flatMap(({ familyId, classroom, makeUps }) =>
        makeUps.map((makeUp) => (
          <View
            key={`${classroom.enrollmentId}:${makeUp.occurrenceKey}`}
            style={s.offerNote}
          >
            <Text style={s.body}>
              {LATE_CANCEL_ALLOWANCE_COPY.available(
                new Date(makeUp.startAt).toLocaleDateString(),
                formatCalendarDate(makeUp.makeUpBy),
              )}
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() =>
                open('makeup', {
                  ...makeUp,
                  familyId,
                  enrollmentId: classroom.enrollmentId,
                  classroomTitle: classroom.classroomTitle,
                  learnerName: classroom.learnerName,
                })
              }
              style={s.secondaryButton}
            >
              <Text style={s.secondaryButtonText}>Choose a make-up time</Text>
            </TouchableOpacity>
          </View>
        )),
      )}
      {bookings.map(({ familyId, classroom }) => (
        <FamilyExtraLesson
          key={classroom.enrollmentId}
          orgId={orgId}
          familyId={familyId}
          enrollmentId={classroom.enrollmentId}
          refreshBilling={refresh}
          label={
            bookings.length > 1 && classroom.learnerName
              ? `Extra lesson for ${classroom.learnerName}`
              : undefined
          }
          s={s}
        />
      ))}
    </View>
  ) : null;

  return (
    <>
      <SpaceSessionsTab {...tab} extras={extras} actionsFor={actionsFor} />
      <LessonChangeSheet
        orgId={orgId}
        change={change}
        onClose={() => setChange(null)}
        onChanged={refresh}
        onMoveInstead={
          change?.mode === 'cancel' && change.lesson.canReschedule
            ? () => open('reschedule', change.lesson)
            : undefined
        }
        colors={colors}
        s={s}
      />
    </>
  );
}
