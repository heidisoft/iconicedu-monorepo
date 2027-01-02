import React, { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { CalendarClock, CalendarX2 } from 'lucide-react-native';
import { LESSON_CHANGE_COPY, type MyLessonVM } from '@iconicedu/shared-types';
import { NativeSheet } from '@/components/sheets/native-sheet';
import {
  OptionIcon,
  OptionRow,
  optionSheetStyles,
  SheetHeader,
} from '@/components/sheets/option-sheet';
import { useMyLessons } from '@/hooks/use-my-lessons';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { lessonMoment } from '@/lib/billing/lesson-times';
import { useTheme } from '@/providers/theme-provider';
import { LessonChangeSheet, type LessonChange } from './lesson-change-sheet';

type Session = { lessonRef?: string | null };

/**
 * Reschedule and Cancel for a session tile's ⋯ menu (ADR-042 §6), the same on Home and in
 * a classroom's Sessions tab. Render `sheets` once, and give each tile `menuFor(session)`.
 */
export function useLessonChanges(orgId: string, enabled: boolean) {
  const { colors } = useTheme();
  const s = useMemo(() => makeBillingStyles(colors), [colors]);
  const { lessonFor, refresh } = useMyLessons(orgId, enabled);
  const [menu, setMenu] = useState<MyLessonVM | null>(null);
  const [change, setChange] = useState<LessonChange | null>(null);
  // The menu goes away before the next sheet comes up: iOS can't swap them at once.
  const next = useRef<LessonChange | null>(null);

  const offered = (lesson: MyLessonVM, action: 'move' | 'cancel') =>
    !lesson.academyHandles?.includes(action);

  /** Opens the tile's menu; undefined when the viewer has nothing to change. */
  const menuFor = (session: Session) => {
    const lesson = lessonFor(session);
    return lesson && (offered(lesson, 'move') || offered(lesson, 'cancel'))
      ? () => setMenu(lesson)
      : undefined;
  };

  const choose = (mode: LessonChange['mode'], lesson: MyLessonVM) => {
    next.current = { mode, lesson };
    setMenu(null);
  };
  const tutorMoved = Boolean(menu?.role === 'family' && menu.freeAfterTutorMove);

  const sheets = (
    <>
      <NativeSheet
        visible={menu !== null}
        onClose={() => setMenu(null)}
        onDidDismiss={() => {
          const chosen = next.current;
          next.current = null;
          if (chosen) setChange(chosen);
        }}
        testID="lesson-menu-sheet"
      >
        <SheetHeader
          title={menu?.classroomTitle ?? 'Lesson'}
          subtitle={
            menu
              ? [menu.learnerName, lessonMoment(menu.startAt)].filter(Boolean).join(' · ')
              : null
          }
          onClose={() => setMenu(null)}
          colors={colors}
        />
        {menu ? (
          <View style={[optionSheetStyles.body, { paddingBottom: 24 }]}>
            {offered(menu, 'move') ? (
              <OptionRow
                leading={<OptionIcon Icon={CalendarClock} tone="leaf" colors={colors} />}
                label={tutorMoved ? 'Pick another time' : 'Reschedule'}
                sublabel={
                  !menu.canReschedule && menu.moved ? LESSON_CHANGE_COPY.movedOnce : null
                }
                disabled={!menu.canReschedule}
                onPress={() => choose('reschedule', menu)}
                colors={colors}
              />
            ) : null}
            {offered(menu, 'cancel') ? (
              <OptionRow
                leading={<OptionIcon Icon={CalendarX2} tone="danger" colors={colors} />}
                label={tutorMoved ? 'Cancel free' : 'Cancel lesson'}
                destructive
                disabled={!menu.canCancel}
                onPress={() => choose('cancel', menu)}
                colors={colors}
              />
            ) : null}
          </View>
        ) : null}
      </NativeSheet>
      <LessonChangeSheet
        orgId={orgId}
        change={change}
        onClose={() => setChange(null)}
        onChanged={refresh}
        onMoveInstead={
          change?.mode === 'cancel' &&
          change.lesson.role !== 'tutor' &&
          change.lesson.canReschedule
            ? () => setChange({ mode: 'reschedule', lesson: change.lesson })
            : undefined
        }
        colors={colors}
        s={s}
      />
    </>
  );

  return { menuFor, lessonFor, open: setChange, refresh, sheets };
}
