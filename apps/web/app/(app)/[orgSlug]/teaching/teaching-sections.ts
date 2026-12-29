import {
  CalendarClock,
  CalendarPlus,
  CalendarX2,
  Coins,
  GraduationCap,
  Plane,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import { TUTOR_CANCELLATION_TERMS_COPY } from '@iconicedu/shared-types';

export type TeachingTab =
  | 'availability'
  | 'away'
  | 'rates'
  | 'cancellations'
  | 'extra'
  | 'new-class'
  | 'invite';

export type TeachingSection = {
  /** The last part of the page's address, and the `?tab=` value older links have. */
  id: TeachingTab;
  /** The short name in the side menu. */
  label: string;
  title: string;
  description: string;
  icon: LucideIcon;
  /** The pastel behind the page's icon. */
  accent: string;
  /** Its panel puts a button beside the heading (`TeachingActions`). */
  hasAction?: boolean;
};

/** The Teaching pages, grouped as the side menu shows them. */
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
        title: 'Weekly availability',
        description: 'Choose the hours families can book you every week.',
        icon: CalendarClock,
        accent: 'bg-accent-lime text-accent-lime-foreground',
      },
      {
        id: 'away',
        label: 'Away times',
        title: 'Away times',
        description:
          'Families cannot book you while you are away. Classes already booked stay booked; the academy will move or cancel them with the families.',
        icon: Plane,
        hasAction: true,
        accent: 'bg-accent-periwinkle text-accent-periwinkle-foreground',
      },
    ],
  },
  {
    label: 'Pay and terms',
    sections: [
      {
        id: 'rates',
        label: 'Rates',
        title: 'Your rates',
        description: 'What you are paid per hour for each subject and grade you teach.',
        icon: Coins,
        accent: 'bg-accent-peach text-accent-peach-foreground',
      },
      {
        id: 'cancellations',
        label: 'Cancellations',
        title: TUTOR_CANCELLATION_TERMS_COPY.title,
        description: TUTOR_CANCELLATION_TERMS_COPY.intro,
        icon: CalendarX2,
        hasAction: true,
        accent: 'bg-accent-coral text-accent-coral-foreground',
      },
    ],
  },
  {
    label: 'Grow your classes',
    sections: [
      {
        id: 'extra',
        label: 'Extra lessons',
        title: 'Extra lessons',
        description:
          'Offer a family one-off lessons from your free hours. They choose which to accept, and pay for them the way they pay for their weekly class.',
        icon: CalendarPlus,
        hasAction: true,
        accent: 'bg-accent-pink text-accent-pink-foreground',
      },
      {
        id: 'new-class',
        label: 'New class',
        title: 'New class',
        description:
          'Offer a weekly class to a family you teach, for a brother or sister. The family chooses which child it’s for, adds them if they aren’t on the app yet, and books it at the usual price.',
        icon: GraduationCap,
        accent: 'bg-accent-periwinkle text-accent-periwinkle-foreground',
      },
      {
        id: 'invite',
        label: 'Invite families',
        title: 'Invite families',
        description:
          'Share your own link. Families who open it sign up and see your free times first.',
        icon: UserPlus,
        accent: 'bg-accent-lime text-accent-lime-foreground',
      },
    ],
  },
];

const SECTIONS = TEACHING_GROUPS.flatMap(({ sections }) => sections);

/** The page with this id; Availability when it is missing or no longer exists. */
export function teachingSection(tab?: string | null): TeachingSection {
  return SECTIONS.find(({ id }) => id === tab) ?? SECTIONS[0]!;
}
