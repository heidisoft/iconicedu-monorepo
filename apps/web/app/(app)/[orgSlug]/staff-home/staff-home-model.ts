import type { StaffHomeAttentionVM, StaffHomeVM } from '@iconicedu/shared-types';
import type { AdminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';

export type StaffHomeAttentionRow = {
  kind: StaffHomeAttentionVM['kind'];
  count: number;
  title: string;
  description: string;
  href: string;
};

const ATTENTION: Record<
  StaffHomeAttentionVM['kind'],
  { one: string; many: string; description: string; path: string }
> = {
  disputed_sessions: {
    one: 'session reported as a problem',
    many: 'sessions reported as problems',
    description: 'A tutor or family says it did not go as planned',
    path: 'attendance/sessions',
  },
  attendance_to_decide: {
    one: 'absence or short lesson to decide',
    many: 'absences or short lessons to decide',
    description: 'Staff recorded it; you decide what the family pays',
    path: 'attendance/sessions?status=waiting',
  },
  unconfirmed_sessions: {
    one: 'lesson nobody confirmed',
    many: 'lessons nobody confirmed',
    description: 'Not charged or paid until someone says it took place',
    path: 'attendance/sessions?status=pending',
  },
  billing_exceptions: {
    one: 'billing item to resolve',
    many: 'billing items to resolve',
    description: 'Payments, refunds and bills in the exception queue',
    path: 'billing/exceptions',
  },
  tutor_rates: {
    one: 'tutor rate to approve',
    many: 'tutor rates to approve',
    description: 'New rates wait until you decide',
    path: 'billing/tutor-rates',
  },
  families_need_lead: {
    one: 'family needs a lead',
    many: 'families need a lead',
    description: 'Choose who looks after them',
    path: 'users/families/needs-lead',
  },
  invited_people: {
    one: 'invitation not accepted',
    many: 'invitations not accepted',
    description: 'Resend or copy their invite link',
    path: 'users/pending',
  },
  subjects_not_bookable: {
    one: 'subject families can’t book',
    many: 'subjects families can’t book',
    description: 'Pricing, class or tutor setup is missing',
    path: 'settings/subjects',
  },
};

export function attentionRows(
  attention: StaffHomeAttentionVM[],
  orgSlug: string,
): StaffHomeAttentionRow[] {
  return attention.map(({ kind, count }) => {
    const copy = ATTENTION[kind];
    return {
      kind,
      count,
      title: count === 1 ? copy.one : copy.many,
      description: copy.description,
      href: `/${orgSlug}/admin/${copy.path}`,
    };
  });
}

export type StaffHomeSetupStep = {
  id: 'tutor' | 'student' | 'classroom';
  title: string;
  description: string;
  href: string;
  done: boolean;
};

/**
 * First steps for a new workspace. Empty once each has been done, or when the person
 * cannot do them or their state is unknown.
 */
export function setupSteps(
  home: Pick<StaffHomeVM, 'activeClassrooms' | 'people'> | null,
  can: AdminPermissionCheck,
  orgSlug: string,
): StaffHomeSetupStep[] {
  const admin = `/${orgSlug}/admin`;
  const steps: StaffHomeSetupStep[] = [];
  if (home?.people && can('users.invite'))
    steps.push(
      {
        id: 'tutor',
        title: 'Invite a tutor',
        description: 'They add the subjects they teach and when they are free.',
        href: `${admin}/users/tutors`,
        done: home.people.tutors > 0,
      },
      {
        id: 'student',
        title: 'Invite a family',
        description: 'Parents join first, then add their children.',
        href: `${admin}/users/parents`,
        done: home.people.students > 0,
      },
    );
  if (home && home.activeClassrooms !== null && can('classrooms.create'))
    steps.push({
      id: 'classroom',
      title: 'Create a classroom',
      description: 'Bring a tutor and students together and set the schedule.',
      href: `${admin}/classrooms/new`,
      done: home.activeClassrooms > 0,
    });
  return steps.some((step) => !step.done) ? steps : [];
}

export type StaffHomeShortcut = {
  id: 'book' | 'users' | 'classrooms' | 'attendance' | 'billing' | 'channel';
  label: string;
  href: string;
};

export function staffShortcuts(
  can: AdminPermissionCheck,
  orgSlug: string,
): StaffHomeShortcut[] {
  const admin = `/${orgSlug}/admin`;
  return [
    ...(can('billing.view') && can('billing.operate')
      ? [
          {
            id: 'book' as const,
            label: 'Book for a family',
            href: `${admin}/billing/booking`,
          },
        ]
      : []),
    ...(can('users.view')
      ? [{ id: 'users' as const, label: 'Find a person', href: `${admin}/users` }]
      : []),
    ...(can('classrooms.view')
      ? [
          {
            id: 'classrooms' as const,
            label: 'Classrooms',
            href: `${admin}/classrooms`,
          },
        ]
      : []),
    ...(can('classrooms.attendance')
      ? [
          {
            id: 'attendance' as const,
            label: 'Completed sessions',
            href: `${admin}/attendance/sessions`,
          },
        ]
      : []),
    ...(can('billing.view')
      ? [{ id: 'billing' as const, label: 'Billing', href: `${admin}/billing` }]
      : []),
    ...(can('channels.create')
      ? [
          {
            id: 'channel' as const,
            label: 'New channel',
            href: `${admin}/channels/new`,
          },
        ]
      : []),
  ];
}
