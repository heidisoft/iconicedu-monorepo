import React, { useMemo } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  formatCalendarDate,
  LATE_CANCEL_ALLOWANCE_COPY,
  LESSON_CHANGE_COPY,
} from '@iconicedu/shared-types';
import { FamilyExtraLesson } from '@/components/billing/family-extra-lesson';
import { SpaceSessionsTab } from '@/components/messages/space-sessions-tab';
import { useClassroomBookings } from '@/hooks/use-classroom-bookings';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';
import { useLessonChanges } from './lesson-changes';

/**
 * A classroom's Sessions tab. The guardian who pays and the tutor reschedule or cancel a
 * lesson from its ⋯ menu (ADR-042 §6); the guardian also chooses make-up times and books
 * one more lesson here (ADR-041). Everyone else sees the sessions alone.
 */
export function ClassroomSessionsTab({
  orgId,
  channelId,
  ...tab
}: { orgId: string; channelId: string } & Omit<
  React.ComponentProps<typeof SpaceSessionsTab>,
  'extras' | 'actionsFor' | 'menuFor'
>) {
  const { colors } = useTheme();
  const s = useMemo(() => makeBillingStyles(colors), [colors]);
  const { isViewingAsChild } = useFamilyView();
  const bookings = useClassroomBookings(orgId, channelId, !isViewingAsChild);
  const { menuFor, lessonFor, open, refresh, sheets } = useLessonChanges(
    orgId,
    !isViewingAsChild,
  );

  /** Says when the tutor moved a lesson, so the family knows they may answer. */
  const actionsFor = (session: { lessonRef?: string | null }) => {
    const lesson = lessonFor(session);
    if (lesson?.role !== 'family' || !lesson.freeAfterTutorMove) return null;
    return (
      <Text style={[s.muted, { paddingHorizontal: 16, paddingBottom: 12 }]}>
        {LESSON_CHANGE_COPY.familyTutorMoved(lesson.canReschedule)}
      </Text>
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
                open({
                  mode: 'makeup',
                  lesson: {
                    ...makeUp,
                    role: 'family',
                    familyId,
                    enrollmentId: classroom.enrollmentId,
                    classroomTitle: classroom.classroomTitle,
                    learnerName: classroom.learnerName,
                  },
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
          colors={colors}
        />
      ))}
    </View>
  ) : null;

  return (
    <>
      <SpaceSessionsTab
        {...tab}
        extras={extras}
        actionsFor={actionsFor}
        menuFor={menuFor}
      />
      {sheets}
    </>
  );
}
