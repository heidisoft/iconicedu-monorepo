'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  Banknote,
  BadgeCheck,
  BookOpenCheck,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  GraduationCap,
  Hash,
  Hourglass,
  Plus,
  Search,
  Tag,
  UserRoundPlus,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { MyLessonActionsProvider } from '@iconicedu/web/components/lessons/my-lesson-actions-provider';

import { InviteUserDialog } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/invite-dialog';
import type {
  StaffHomeAttentionRow,
  StaffHomeSetupStep,
  StaffHomeShortcut,
} from './staff-home-model';
import { HomeAutoRefresh } from '../home/home-auto-refresh';
import type { HomeDay } from '../home/home-model';
import { HomeSessions } from '../home/home-sessions';
import {
  HOME_CARD,
  HOME_FOCUS,
  HOME_SHORTCUT,
  HomeHeading,
  plural,
} from '../home/home-ui';

export type StaffHomeProps = {
  orgId: string;
  orgSlug: string;
  profileId?: string;
  heading: { greeting: string; today: string };
  days: HomeDay[];
  /** Sessions in the next two weeks beyond those listed. */
  hiddenSessionCount: number;
  sessionCounts: { today: number; laterThisWeek: number; nextWeek: number };
  completion: { completed: number; pending: number } | null;
  activeClassrooms: number | null;
  people: { students: number; tutors: number } | null;
  /** The families and classrooms they look after. */
  assignedWork?: ReactNode;
  attention: StaffHomeAttentionRow[];
  attentionIncomplete: boolean;
  setup: StaffHomeSetupStep[];
  shortcuts: StaffHomeShortcut[];
  permissions: {
    invite: boolean;
    createClassroom: boolean;
    viewAttendance: boolean;
    manageSessions: boolean;
  };
  timezone: string | null;
};

const ATTENTION_ICONS: Record<StaffHomeAttentionRow['kind'], LucideIcon> = {
  disputed_sessions: CircleAlert,
  attendance_to_decide: CalendarCheck,
  unconfirmed_sessions: Hourglass,
  billing_exceptions: Banknote,
  tutor_rates: BadgeCheck,
  families_need_lead: UserRoundPlus,
  invited_people: Hourglass,
  subjects_not_bookable: Tag,
};

const SHORTCUT_ICONS: Record<StaffHomeShortcut['id'], LucideIcon> = {
  book: CalendarPlus,
  users: Search,
  classrooms: BookOpenCheck,
  attendance: CalendarCheck,
  billing: Banknote,
  channel: Hash,
};

export function StaffHome({
  orgId,
  orgSlug,
  profileId,
  heading,
  days,
  hiddenSessionCount,
  sessionCounts,
  completion,
  activeClassrooms,
  people,
  assignedWork,
  attention,
  attentionIncomplete,
  setup,
  shortcuts,
  permissions,
  timezone,
}: StaffHomeProps) {
  const calendarHref = `/${orgSlug}/class-schedule`;
  const admin = `/${orgSlug}/admin`;
  // A new workspace would show a row of zeros; its first steps take that place.
  const showTotals = !setup.length || days.length > 0 || activeClassrooms !== 0;

  return (
    <div className="mx-auto flex w-full max-w-[100rem] flex-col gap-4">
      <HomeAutoRefresh />
      <HomeHeading
        {...heading}
        actions={
          <>
            {permissions.createClassroom ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`${admin}/classrooms/new`}>
                  <Plus aria-hidden className="mr-1.5 size-3.5" />
                  New classroom
                </Link>
              </Button>
            ) : null}
            {permissions.invite ? <InviteUserDialog orgId={orgId} /> : null}
          </>
        }
      />

      {setup.length ? <SetupSteps steps={setup} /> : null}

      {showTotals ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
          <StatTile
            label="Sessions left today"
            value={sessionCounts.today}
            detail={
              sessionCounts.laterThisWeek > 0
                ? `${sessionCounts.laterThisWeek} later this week`
                : `${sessionCounts.nextWeek} next week`
            }
            icon={CalendarClock}
            className="bg-accent-periwinkle text-accent-periwinkle-foreground"
            href={calendarHref}
          />
          {completion ? (
            <StatTile
              label="Completed this month"
              value={completion.completed}
              detail={`${completion.pending} awaiting confirmation`}
              icon={CalendarCheck}
              className="bg-primary-subtle text-accent-foreground"
              href={
                permissions.viewAttendance ? `${admin}/attendance/sessions` : undefined
              }
            />
          ) : null}
          {activeClassrooms !== null ? (
            <StatTile
              label="Active classrooms"
              value={activeClassrooms}
              detail="See all classrooms"
              icon={BookOpenCheck}
              className="bg-accent-peach text-accent-peach-foreground"
              href={`${admin}/classrooms/active`}
            />
          ) : null}
          {people ? (
            <StatTile
              label="Students"
              value={people.students}
              detail={`with ${plural(people.tutors, 'tutor')}`}
              icon={GraduationCap}
              className="bg-accent-pink text-accent-pink-foreground"
              href={`${admin}/users/students`}
            />
          ) : null}
        </div>
      ) : null}

      {assignedWork}

      {/* On a phone: work to do, then the schedule, then shortcuts. */}
      <div className="grid items-start gap-4 lg:grid-cols-[13fr_7fr] lg:grid-rows-[auto_1fr]">
        <Attention rows={attention} incomplete={attentionIncomplete} />
        <section
          aria-labelledby="staff-sessions"
          className={cn(HOME_CARD, 'lg:col-start-1 lg:row-span-2 lg:row-start-1')}
        >
          <div className="flex items-center justify-between gap-3">
            <h3 id="staff-sessions" className="text-base font-semibold">
              Upcoming sessions
            </h3>
            <Link
              href={calendarHref}
              className={cn(
                'rounded-md text-sm font-medium text-primary hover:underline',
                HOME_FOCUS,
              )}
            >
              Open calendar
            </Link>
          </div>
          <MyLessonActionsProvider
            orgId={orgId}
            orgSlug={orgSlug}
            canManageSessions={permissions.manageSessions}
            timeZone={timezone}
          >
            <HomeSessions
              orgId={orgId}
              profileId={profileId}
              days={days}
              emptyDescription="Sessions appear here once a classroom has a schedule."
            />
          </MyLessonActionsProvider>
          {hiddenSessionCount > 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              {plural(hiddenSessionCount, 'more session')} by the end of next week.
            </p>
          ) : null}
        </section>
        {shortcuts.length ? (
          <section aria-labelledby="staff-shortcuts" className={HOME_CARD}>
            <h3 id="staff-shortcuts" className="text-base font-semibold">
              Shortcuts
            </h3>
            <ul className="mt-3 grid grid-cols-2 gap-2">
              {shortcuts.map(({ id, label, href }) => {
                const Icon = SHORTCUT_ICONS[id];
                return (
                  <li key={id} className="min-w-0">
                    <Link href={href} className={HOME_SHORTCUT}>
                      <Icon aria-hidden className="size-4 shrink-0 text-primary" />
                      <span className="min-w-0 break-words">{label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  detail,
  icon: Icon,
  className,
  href,
}: {
  label: string;
  value: number;
  detail: string;
  icon: LucideIcon;
  /** Pastel tile colours. */
  className: string;
  href?: string;
}) {
  const body: ReactNode = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">{label}</span>
        <span className="hidden rounded-xl bg-card p-2 shadow-soft sm:inline-flex">
          <Icon aria-hidden className="size-4" />
        </span>
      </span>
      <span className="mt-auto block pt-2 text-4xl font-medium tracking-tight tabular-nums text-foreground">
        {value}
      </span>
      <span className="mt-1 block text-sm font-medium">{detail}</span>
    </>
  );
  const tile = cn('flex min-w-0 flex-col rounded-2xl p-4 shadow-soft sm:p-5', className);
  return href ? (
    <Link
      href={href}
      className={cn(tile, 'transition-shadow hover:shadow-soft-lg', HOME_FOCUS)}
    >
      {body}
    </Link>
  ) : (
    <div className={tile}>{body}</div>
  );
}

function Attention({
  rows,
  incomplete,
}: {
  rows: StaffHomeAttentionRow[];
  incomplete: boolean;
}) {
  return (
    <section aria-labelledby="staff-attention" className={HOME_CARD}>
      <h3 id="staff-attention" className="text-base font-semibold">
        Needs attention
      </h3>
      {rows.length ? (
        <ul className="-mx-2 mt-2 flex flex-col">
          {rows.map((row) => {
            const Icon = ATTENTION_ICONS[row.kind];
            return (
              <li key={row.kind}>
                <Link
                  href={row.href}
                  className={cn(
                    'flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-muted/60',
                    HOME_FOCUS,
                  )}
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-warning/10 text-warning">
                    <Icon aria-hidden className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">
                      {row.count} {row.title}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {row.description}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : incomplete ? null : (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <CircleCheck aria-hidden className="size-4 shrink-0 text-success" />
          Nothing is waiting for you.
        </p>
      )}
      {incomplete ? (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          Some items could not be checked. Reload the page to try again.
        </p>
      ) : null}
    </section>
  );
}

function SetupSteps({ steps }: { steps: StaffHomeSetupStep[] }) {
  const done = steps.filter((step) => step.done).length;
  return (
    <section aria-labelledby="staff-setup" className={HOME_CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id="staff-setup" className="text-base font-semibold">
          Get your academy started
        </h3>
        <p className="text-sm text-muted-foreground">
          {done} of {steps.length} done
        </p>
      </div>
      <ol className="mt-4 grid gap-3 md:grid-flow-col md:auto-cols-fr">
        {steps.map((step, index) => (
          <li key={step.id} className="min-w-0">
            <Link
              href={step.href}
              className={cn(
                'flex h-full items-start gap-3 rounded-2xl border border-border p-4 transition-colors hover:bg-muted/60',
                HOME_FOCUS,
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                  step.done
                    ? 'bg-primary-subtle text-primary'
                    : 'bg-action text-action-foreground',
                )}
              >
                {step.done ? <Check className="size-4" /> : index + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">
                  {step.title}
                  {step.done ? <span className="sr-only"> (done)</span> : null}
                </span>
                <span className="mt-0.5 block text-sm text-muted-foreground">
                  {step.description}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
