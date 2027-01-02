import {
  CalendarClock,
  CalendarPlus,
  CalendarX2,
  Coins,
  GraduationCap,
  Plane,
  UserPlus,
  type LucideIcon,
} from 'lucide-react-native';
import { TUTOR_CANCELLATION_TERMS_COPY } from '@iconicedu/shared-types';
import type { AppColors } from '@/lib/theme';

export type TeachingTab =
  | 'availability'
  | 'away'
  | 'rates'
  | 'cancellations'
  | 'extra'
  | 'new-class'
  | 'invite';

export type TeachingSection = {
  /** The `?tab=` value; notices open a page with it. */
  id: TeachingTab;
  /** The short name in the menu. */
  label: string;
  /** What it is for, in the menu. */
  hint: string;
  title: string;
  description: string;
  icon: LucideIcon;
  /** The pastel behind the page's icon. */
  accent: readonly [background: keyof AppColors, icon: keyof AppColors];
};

/** The Teaching pages, grouped and worded as the web side menu and pages are. */
export const TEACHING_GROUPS: readonly {
  label: string;
  sections: readonly TeachingSection[];
}[] = [
  {
    label: 'Schedule',
    sections: [
      {
        id: 'availability',
        label: 'Availability',
        hint: 'Hours families can book',
        title: 'Weekly availability',
        description: 'Choose the hours families can book you every week.',
        icon: CalendarClock,
        accent: ['lime', 'limeFg'],
      },
      {
        id: 'away',
        label: 'Away times',
        hint: 'Days off and breaks',
        title: 'Away times',
        description:
          'Families cannot book you while you are away. Classes already booked stay booked; the academy will move or cancel them with the families.',
        icon: Plane,
        accent: ['periwinkle', 'periwinkleFg'],
      },
    ],
  },
  {
    label: 'Pay and terms',
    sections: [
      {
        id: 'rates',
        label: 'Rates',
        hint: 'What you are paid per hour',
        title: 'Your rates',
        description: 'What you are paid per hour for each subject and grade you teach.',
        icon: Coins,
        accent: ['peach', 'peachFg'],
      },
      {
        id: 'cancellations',
        label: 'Cancellations',
        hint: 'Your terms for late changes',
        title: TUTOR_CANCELLATION_TERMS_COPY.title,
        description: TUTOR_CANCELLATION_TERMS_COPY.intro,
        icon: CalendarX2,
        accent: ['coral', 'coralFg'],
      },
    ],
  },
  {
    label: 'Grow your classes',
    sections: [
      {
        id: 'extra',
        label: 'Extra lessons',
        hint: 'Offer one-off lessons',
        title: 'Extra lessons',
        description:
          'Offer a family one-off lessons from your free hours. They choose which to accept, and pay for them the way they pay for their weekly class.',
        icon: CalendarPlus,
        accent: ['pink', 'pinkFg'],
      },
      {
        id: 'new-class',
        label: 'New class',
        hint: 'For a brother or sister',
        title: 'New class',
        description:
          'Offer a weekly class to a family you teach, for a brother or sister. The family chooses which child it’s for, adds them if they aren’t on the app yet, and books it at the usual price.',
        icon: GraduationCap,
        accent: ['periwinkle', 'periwinkleFg'],
      },
      {
        id: 'invite',
        label: 'Invite families',
        hint: 'Share your own link',
        title: 'Invite families',
        description:
          'Share your own link. Families who open it sign up and see your free times first.',
        icon: UserPlus,
        accent: ['lime', 'limeFg'],
      },
    ],
  },
];

/** The page `?tab=` names; none for the menu, or for a page that no longer exists. */
export function teachingSection(tab?: string): TeachingSection | undefined {
  return TEACHING_GROUPS.flatMap(({ sections }) => sections).find(({ id }) => id === tab);
}
